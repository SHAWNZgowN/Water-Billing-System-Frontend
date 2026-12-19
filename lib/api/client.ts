import { API_BASE_URL } from "@/lib/config";
import type {
  LoginCredentials,
  ReadingHistoryEntry,
  ReadingSubmission,
  ReadingSubmissionResponse,
  TokenPair,
  TokenRefreshResponse,
  WorklistAssignment,
} from "@/lib/api/types";
import { secureTokenStore, TokenStoreError, type TokenStore } from "@/lib/api/tokenStore";
import {
  fileReadingImageCache,
  ImageDownloadHttpError,
  type ReadingImageCache,
} from "@/lib/readings/imageCache";

type Fetch = typeof fetch;

/** Upper bound on a single HTTP request so hung cellular sockets become retryable errors. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Field-level messages from a 400 response, keyed by request field. */
    readonly fields: Record<string, string[]> = {}
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export class SessionExpiredError extends ApiError {
  constructor() {
    super("Your session expired. Sign in again to continue.", 401);
    this.name = "SessionExpiredError";
  }
}

export class ApiClient {
  private accessToken: string | null = null;
  private sessionUserId: string | null = null;
  private refreshInFlight: Promise<string> | null = null;
  private onSessionExpired: () => void = () => {};

  constructor(
    private readonly baseUrl = API_BASE_URL,
    private readonly tokenStore: TokenStore = secureTokenStore,
    private readonly fetcher: Fetch = fetch,
    private readonly imageCache: ReadingImageCache = fileReadingImageCache,
    private readonly timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
  ) {}

  setSessionExpiredHandler(handler: () => void) {
    this.onSessionExpired = handler;
  }

  /** Identity of the currently authenticated reader, or null when signed out. */
  getSessionUserId(): string | null {
    return this.sessionUserId;
  }

  async signIn(credentials: LoginCredentials): Promise<void> {
    const tokens = await this.send<TokenPair>("/token/", {
      method: "POST",
      body: JSON.stringify(credentials),
    });
    const userId =
      extractJwtSubject(tokens.refresh) ??
      extractJwtSubject(tokens.access) ??
      credentials.username.trim().toLowerCase();
    await this.tokenStore.setRefreshToken(tokens.refresh);
    await this.tokenStore.setSessionUser?.(userId);
    this.accessToken = tokens.access;
    this.sessionUserId = userId;
  }

  async restoreSession(): Promise<boolean> {
    let refresh: string | null;
    try {
      refresh = await this.tokenStore.getRefreshToken();
    } catch (error) {
      throw new TokenStoreError("Couldn't read saved session.", error);
    }
    if (!refresh) {
      this.sessionUserId = null;
      return false;
    }

    // Resolve user identity before refresh so an offline relaunch still scopes queued work.
    this.sessionUserId = await this.resolveStoredUserId(refresh);

    try {
      this.accessToken = await this.refreshAccess(refresh);
      const jwtUser = extractJwtSubject(this.accessToken);
      if (jwtUser && jwtUser !== this.sessionUserId) {
        this.sessionUserId = jwtUser;
        await this.tokenStore.setSessionUser?.(jwtUser).catch(() => {});
      }
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await this.clearSession();
        this.onSessionExpired();
        return false;
      }
      throw error;
    }
  }

  async signOut(): Promise<void> {
    await this.clearSession();
  }

  /** Active assignments for the signed-in reader; server order, stops in sequence order. */
  async listWorklist(): Promise<WorklistAssignment[]> {
    return this.request<WorklistAssignment[]>("/plumber/worklist/");
  }

  /** Read-only submitted-reading history for the signed-in reader. */
  async listReadings(): Promise<ReadingHistoryEntry[]> {
    return this.request<ReadingHistoryEntry[]>("/plumber/readings/");
  }

  /**
   * Submit one reading: JSON without a photo, multipart form data when the
   * payload carries a local image. The response is server-authoritative.
   */
  async submitReading(payload: ReadingSubmission): Promise<ReadingSubmissionResponse> {
    const { image_uri, ...fields } = payload;
    if (!image_uri) {
      return this.request<ReadingSubmissionResponse>("/plumber/submission/", {
        method: "POST",
        body: JSON.stringify(fields),
      });
    }
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      form.append(key, String(value));
    }
    form.append("meter_image", {
      uri: image_uri,
      name: image_uri.split(/[\\/]/).pop() ?? "meter.jpg",
      type: "image/jpeg",
    } as unknown as Blob);
    return this.request<ReadingSubmissionResponse>("/plumber/submission/", {
      method: "POST",
      body: form as unknown as BodyInit,
    });
  }

  /**
   * Stream meter photo directly to disk cache through the permission-checked
   * image endpoint, refreshing once and replaying on a 401. The server
   * `image_url` is never fetched as public media, and bytes are never buffered
   * in JavaScript memory.
   */
  async readingImage(readingId: number): Promise<string> {
    const url = this.url(`/plumber/readings/${readingId}/image/`);
    const downloadOnce = async (access: string) => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.timeoutMs);
      try {
        return await this.imageCache.download(
          readingId,
          url,
          { Authorization: `Bearer ${access}` },
          controller.signal
        );
      } catch (error) {
        if (timedOut) {
          throw new Error("Request timed out. Check your connection and try again.");
        }
        if (error instanceof ImageDownloadHttpError) {
          throw new ApiError("Request failed. Try again.", error.status);
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      const access = this.accessToken ?? (await this.refreshAccess());
      try {
        return await downloadOnce(access);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          return await downloadOnce(await this.refreshAccess());
        }
        throw error;
      }
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        !(error instanceof SessionExpiredError)
      ) {
        await this.clearSession();
        this.onSessionExpired();
        throw new SessionExpiredError();
      }
      throw error;
    }
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    return this.withAuth(path, init, (response) => this.readResponse<T>(response));
  }

  /** Run an authenticated fetch, refreshing once and replaying on a 401. */
  private async withAuth<T>(
    path: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>
  ): Promise<T> {
    try {
      // After an offline relaunch the access token is still unset; the stored
      // refresh token backs a refresh retry here once the network returns.
      const access = this.accessToken ?? (await this.refreshAccess());
      const firstResponse = await this.authorizedFetch(path, init, access);
      if (firstResponse.status !== 401) return read(firstResponse);
      return read(await this.authorizedFetch(path, init, await this.refreshAccess()));
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        // A missing-token SessionExpiredError is not a server rejection; never
        // wipe the store or fire the handler for it (e.g. after signOut).
        !(error instanceof SessionExpiredError)
      ) {
        await this.clearSession();
        this.onSessionExpired();
        throw new SessionExpiredError();
      }
      throw error;
    }
  }

  private async refreshAccess(refreshToken?: string): Promise<string> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      const refresh = refreshToken ?? (await this.tokenStore.getRefreshToken());
      if (!refresh) throw new SessionExpiredError();
      const result = await this.send<TokenRefreshResponse>("/token/refresh/", {
        method: "POST",
        body: JSON.stringify({ refresh }),
      });
      this.accessToken = result.access;
      return result.access;
    })();
    try {
      return await this.refreshInFlight;
    } finally {
      this.refreshInFlight = null;
    }
  }

  private async authorizedFetch(path: string, init: RequestInit, access: string) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${access}`);
    // FormData bodies set their own multipart boundary; never force JSON on them.
    if (typeof init.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    return this.fetchWithTimeout(path, { ...init, headers });
  }

  private async send<T>(path: string, init: RequestInit): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Content-Type", "application/json");
    return this.readResponse<T>(await this.fetchWithTimeout(path, { ...init, headers }));
  }

  private async fetchWithTimeout(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const externalSignal = init.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    try {
      return await this.fetcher(this.url(path), { ...init, signal: controller.signal });
    } catch (error) {
      if (timedOut) {
        throw new Error("Request timed out. Check your connection and try again.");
      }
      throw error;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  private async readResponse<T>(response: Response): Promise<T> {
    const body: unknown = await response.json().catch(() => ({}));
    if (!response.ok) throw apiError(body, response.status);
    return body as T;
  }

  private url(path: string) {
    return `${this.baseUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;
  }

  private async resolveStoredUserId(refreshToken: string): Promise<string | null> {
    const fromJwt = extractJwtSubject(refreshToken);
    if (fromJwt) return fromJwt;
    if (!this.tokenStore.getSessionUser) return null;
    try {
      return await this.tokenStore.getSessionUser();
    } catch (error) {
      throw new TokenStoreError("Couldn't read saved session.", error);
    }
  }

  private async clearSession() {
    this.accessToken = null;
    this.sessionUserId = null;
    await this.tokenStore.clear();
  }
}

function extractJwtSubject(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(globalThis.atob(padded)) as {
      user_id?: unknown;
      sub?: unknown;
    };
    const claim = payload.user_id ?? payload.sub;
    if (typeof claim === "string" || typeof claim === "number") {
      const value = String(claim).trim();
      return value.length > 0 ? value : null;
    }
    return null;
  } catch {
    return null;
  }
}

function apiError(body: unknown, status: number) {
  return new ApiError(errorMessage(body), status, errorFields(body));
}

/** Field-level messages from a DRF error body (``{"field": ["message"]}``). */
function errorFields(body: unknown): Record<string, string[]> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const fields: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "detail" || key === "code" || value == null) continue;
    const messages = (Array.isArray(value) ? value : [value]).map(String).filter(Boolean);
    if (messages.length > 0) fields[key] = messages;
  }
  return fields;
}

function errorMessage(body: unknown): string {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const { detail } = body as { detail?: unknown };
    if (typeof detail === "string" && detail) return detail;
    const first = Object.values(errorFields(body)).flat()[0];
    if (first) return first;
  }
  return "Request failed. Try again.";
}

export const apiClient = new ApiClient();

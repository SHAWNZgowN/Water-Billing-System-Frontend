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
import { secureTokenStore, type TokenStore } from "@/lib/api/tokenStore";

type Fetch = typeof fetch;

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
  private refreshInFlight: Promise<string> | null = null;
  private onSessionExpired: () => void = () => {};

  constructor(
    private readonly baseUrl = API_BASE_URL,
    private readonly tokenStore: TokenStore = secureTokenStore,
    private readonly fetcher: Fetch = fetch
  ) {}

  setSessionExpiredHandler(handler: () => void) {
    this.onSessionExpired = handler;
  }

  async signIn(credentials: LoginCredentials): Promise<void> {
    const tokens = await this.send<TokenPair>("/token/", {
      method: "POST",
      body: JSON.stringify(credentials),
    });
    await this.tokenStore.setRefreshToken(tokens.refresh);
    this.accessToken = tokens.access;
  }

  async restoreSession(): Promise<boolean> {
    const refresh = await this.tokenStore.getRefreshToken();
    if (!refresh) return false;

    try {
      this.accessToken = await this.refreshAccess(refresh);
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

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.accessToken) throw new SessionExpiredError();

    const firstResponse = await this.authorizedFetch(path, init, this.accessToken);
    if (firstResponse.status !== 401) return this.readResponse<T>(firstResponse);

    try {
      const access = await this.refreshAccess();
      return this.readResponse<T>(await this.authorizedFetch(path, init, access));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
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
    return this.fetcher(this.url(path), { ...init, headers });
  }

  private async send<T>(path: string, init: RequestInit): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Content-Type", "application/json");
    return this.readResponse<T>(await this.fetcher(this.url(path), { ...init, headers }));
  }

  private async readResponse<T>(response: Response): Promise<T> {
    const body: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new ApiError(errorMessage(body), response.status, errorFields(body));
    }
    return body as T;
  }

  private url(path: string) {
    return `${this.baseUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;
  }

  private async clearSession() {
    this.accessToken = null;
    await this.tokenStore.clear();
  }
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

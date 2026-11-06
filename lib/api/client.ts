import { API_BASE_URL } from "@/lib/config";
import type {
  ApiErrorBody,
  LoginCredentials,
  TokenPair,
  TokenRefreshResponse,
  WorklistAssignment,
} from "@/lib/api/types";
import { secureTokenStore, type TokenStore } from "@/lib/api/tokenStore";

type Fetch = typeof fetch;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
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
    if (init.body && !headers.has("Content-Type")) {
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
    const body = (await response.json().catch(() => ({}))) as ApiErrorBody;
    if (!response.ok) {
      throw new ApiError(body.detail ?? "Request failed. Try again.", response.status);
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

export const apiClient = new ApiClient();

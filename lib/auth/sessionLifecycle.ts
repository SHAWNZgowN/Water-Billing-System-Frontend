import type { QueryClient } from "@tanstack/react-query";
import { ApiError, type ApiClient } from "@/lib/api/client";
import { TokenStoreError } from "@/lib/api/tokenStore";
import type { LoginCredentials } from "@/lib/api/types";
import type { ReadingImageCache } from "@/lib/readings/imageCache";
import type { WorklistCache } from "@/lib/worklist/cache";

export const OFFLINE_RELAUNCH_NOTICE =
  "Working offline. Your queued readings will sync when you're back online.";
export const SESSION_EXPIRED_MESSAGE = "Your session expired. Sign in again to continue.";

export type SessionState = {
  status: "loading" | "signed-in" | "signed-out";
  userId: string | null;
  message: string | null;
  offlineNotice: string | null;
};

type SessionApiClient = Pick<
  ApiClient,
  "signIn" | "restoreSession" | "signOut" | "setSessionExpiredHandler"
> & {
  getSessionUserId?: () => string | null;
};

export type SessionLifecycleDeps = {
  apiClient: SessionApiClient;
  queryClient?: Pick<QueryClient, "cancelQueries" | "clear"> | null;
  worklistCache: Pick<WorklistCache, "clear">;
  imageCache: Pick<ReadingImageCache, "clear">;
  onResetSync?: () => void;
};

/**
 * Single Session Lifecycle boundary (`signIn`, `restore`, `signOut`, `onExpired`):
 * coordinates token storage with all local-state adapters so sign-out, 401 expiry,
 * and user switches never leak cached data or replay queued readings across readers.
 */
export class SessionLifecycle {
  private state: SessionState = {
    status: "loading",
    userId: null,
    message: null,
    offlineNotice: null,
  };
  private listeners = new Set<(state: SessionState) => void>();
  private syncCleanup: (() => void) | null;
  private pendingExpiration: Promise<void> | null = null;

  constructor(private readonly deps: SessionLifecycleDeps) {
    this.syncCleanup = deps.onResetSync ?? null;
  }

  getState(): SessionState {
    return this.state;
  }

  subscribe(listener: (state: SessionState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setSyncCleanup(cleanup: (() => void) | null): void {
    this.syncCleanup = cleanup;
  }

  attach(): void {
    this.deps.apiClient.setSessionExpiredHandler(() => {
      void this.onExpired();
    });
  }

  detach(): void {
    this.deps.apiClient.setSessionExpiredHandler(() => {});
  }

  clearMessage(): void {
    if (this.state.message === null && this.state.offlineNotice === null) return;
    this.update({ ...this.state, message: null, offlineNotice: null });
  }

  async signIn(credentials: LoginCredentials): Promise<boolean> {
    this.update({ ...this.state, message: null, offlineNotice: null });
    try {
      await this.deps.apiClient.signIn(credentials);
      await this.cleanupLocalState();
      const userId =
        this.deps.apiClient.getSessionUserId?.() ?? credentials.username.trim().toLowerCase();
      this.update({
        status: "signed-in",
        userId,
        message: null,
        offlineNotice: null,
      });
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        this.update({
          ...this.state,
          message: "Username or password is incorrect.",
          offlineNotice: null,
        });
        return false;
      }
      this.update({
        ...this.state,
        message: "Couldn't sign in. Check your connection and try again.",
        offlineNotice: null,
      });
      return false;
    }
  }

  async restore(): Promise<SessionState> {
    try {
      const restored = await this.deps.apiClient.restoreSession();
      if (restored) {
        const userId = this.deps.apiClient.getSessionUserId?.() ?? null;
        return this.update({
          status: "signed-in",
          userId,
          message: null,
          offlineNotice: null,
        });
      }
      if (this.pendingExpiration) {
        await this.pendingExpiration;
        return this.state;
      }
      return this.update({
        status: "signed-out",
        userId: null,
        message: null,
        offlineNotice: null,
      });
    } catch (error) {
      if (error instanceof TokenStoreError) {
        await this.cleanupLocalState();
        return this.update({
          status: "signed-out",
          userId: null,
          message: "Couldn't read your saved session. Sign in again to continue.",
          offlineNotice: null,
        });
      }
      if (error instanceof ApiError) {
        await this.cleanupLocalState();
        return this.update({
          status: "signed-out",
          userId: null,
          message: "Couldn't verify your session. Sign in again to continue.",
          offlineNotice: null,
        });
      }
      // Transport/network failure after a stored refresh token was confirmed:
      // stay signed in offline and surface the notice inside the workspace.
      const userId = this.deps.apiClient.getSessionUserId?.() ?? null;
      return this.update({
        status: "signed-in",
        userId,
        message: OFFLINE_RELAUNCH_NOTICE,
        offlineNotice: OFFLINE_RELAUNCH_NOTICE,
      });
    }
  }

  async signOut(): Promise<void> {
    this.syncCleanup?.();
    await this.deps.apiClient.signOut();
    await this.cleanupLocalState();
    this.update({
      status: "signed-out",
      userId: null,
      message: null,
      offlineNotice: null,
    });
  }

  onExpired(): Promise<void> {
    if (this.pendingExpiration) return this.pendingExpiration;
    const run = (async () => {
      this.syncCleanup?.();
      await this.deps.apiClient.signOut().catch(() => {});
      await this.cleanupLocalState();
      this.update({
        status: "signed-out",
        userId: null,
        message: SESSION_EXPIRED_MESSAGE,
        offlineNotice: null,
      });
    })().finally(() => {
      if (this.pendingExpiration === run) this.pendingExpiration = null;
    });
    this.pendingExpiration = run;
    return run;
  }

  private async cleanupLocalState(): Promise<void> {
    this.syncCleanup?.();
    if (this.deps.queryClient) {
      await this.deps.queryClient.cancelQueries().catch(() => {});
      this.deps.queryClient.clear();
    }
    await Promise.all([
      this.deps.worklistCache.clear().catch(() => {}),
      this.deps.imageCache.clear().catch(() => {}),
    ]);
  }

  private update(next: SessionState): SessionState {
    this.state = next;
    for (const listener of this.listeners) listener(next);
    return next;
  }
}

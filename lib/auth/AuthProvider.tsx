import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { apiClient, type ApiClient } from "@/lib/api/client";
import type { LoginCredentials } from "@/lib/api/types";
import { SessionLifecycle, type SessionState } from "@/lib/auth/sessionLifecycle";
import { fileReadingImageCache, type ReadingImageCache } from "@/lib/readings/imageCache";
import { fileWorklistCache, type WorklistCache } from "@/lib/worklist/cache";

type AuthContextValue = {
  status: SessionState["status"];
  userId: string | null;
  message: string | null;
  offlineNotice: string | null;
  signIn(credentials: LoginCredentials): Promise<void>;
  signOut(): Promise<void>;
  clearMessage(): void;
  registerSyncCleanup(cleanup: (() => void) | null): void;
};

export type AuthProviderProps = React.PropsWithChildren<{
  client?: ApiClient;
  worklistCache?: WorklistCache;
  imageCache?: ReadingImageCache;
}>;

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  client = apiClient,
  worklistCache = fileWorklistCache,
  imageCache = fileReadingImageCache,
}: AuthProviderProps) {
  const queryClient = useContext(QueryClientContext);
  const lifecycle = useMemo(
    () =>
      new SessionLifecycle({
        apiClient: client,
        queryClient,
        worklistCache,
        imageCache,
      }),
    [client, imageCache, queryClient, worklistCache]
  );

  const [state, setState] = useState<SessionState>(() => lifecycle.getState());

  useEffect(() => {
    let active = true;
    const unsubscribe = lifecycle.subscribe((next) => {
      if (active) setState(next);
    });
    lifecycle.attach();
    void lifecycle.restore();
    return () => {
      active = false;
      unsubscribe();
      lifecycle.detach();
    };
  }, [lifecycle]);

  const registerSyncCleanup = useCallback(
    (cleanup: (() => void) | null) => {
      lifecycle.setSyncCleanup(cleanup);
    },
    [lifecycle]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      userId: state.userId,
      message: state.message,
      offlineNotice: state.offlineNotice,
      clearMessage: () => lifecycle.clearMessage(),
      signIn: async (credentials) => {
        await lifecycle.signIn(credentials);
      },
      signOut: () => lifecycle.signOut(),
      registerSyncCleanup,
    }),
    [lifecycle, registerSyncCleanup, state.message, state.offlineNotice, state.status, state.userId]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}

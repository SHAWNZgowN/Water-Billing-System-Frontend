import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { ApiError, apiClient } from "@/lib/api/client";
import type { LoginCredentials } from "@/lib/api/types";

type AuthContextValue = {
  status: "loading" | "signed-in" | "signed-out";
  message: string | null;
  signIn(credentials: LoginCredentials): Promise<void>;
  signOut(): Promise<void>;
  clearMessage(): void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: React.PropsWithChildren) {
  const [status, setStatus] = useState<AuthContextValue["status"]>("loading");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiClient.setSessionExpiredHandler(() => {
      if (!active) return;
      setStatus("signed-out");
      setMessage("Your session expired. Sign in again to continue.");
    });
    apiClient
      .restoreSession()
      .then((restored) => {
        if (active) setStatus(restored ? "signed-in" : "signed-out");
      })
      .catch(() => {
        if (active) {
          // Offline relaunch: the stored refresh token is still valid, so stay
          // signed in and let the sync coordinator retry the refresh later.
          setStatus("signed-in");
          setMessage("Working offline. Your queued readings will sync when you're back online.");
        }
      });
    return () => {
      active = false;
      apiClient.setSessionExpiredHandler(() => {});
    };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      message,
      clearMessage: () => setMessage(null),
      signIn: async (credentials) => {
        setMessage(null);
        try {
          await apiClient.signIn(credentials);
          setStatus("signed-in");
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) {
            setMessage("Username or password is incorrect.");
            return;
          }
          setMessage("Couldn't sign in. Check your connection and try again.");
        }
      },
      signOut: async () => {
        await apiClient.signOut();
        setMessage(null);
        setStatus("signed-out");
      },
    }),
    [message, status]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}

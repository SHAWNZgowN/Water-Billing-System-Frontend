import * as SecureStore from "expo-secure-store";

/** Raised when secure token storage cannot be read, distinct from network errors. */
export class TokenStoreError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "TokenStoreError";
  }
}

export interface TokenStore {
  getRefreshToken(): Promise<string | null>;
  setRefreshToken(token: string): Promise<void>;
  getSessionUser?(): Promise<string | null>;
  setSessionUser?(userId: string): Promise<void>;
  clear(): Promise<void>;
}

const REFRESH_TOKEN_KEY = "water-billing.refresh-token";
const SESSION_USER_KEY = "water-billing.session-user";

export const secureTokenStore: TokenStore = {
  getRefreshToken: () => SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
  setRefreshToken: (token) => SecureStore.setItemAsync(REFRESH_TOKEN_KEY, token),
  getSessionUser: () => SecureStore.getItemAsync(SESSION_USER_KEY),
  setSessionUser: (userId) => SecureStore.setItemAsync(SESSION_USER_KEY, userId),
  async clear() {
    await Promise.all([
      SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
      SecureStore.deleteItemAsync(SESSION_USER_KEY),
    ]);
  },
};

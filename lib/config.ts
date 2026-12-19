/**
 * API base URL resolved from environment configuration. EXPO_PUBLIC_ variables
 * are inlined into the bundle, so this setting stays non-secret (no tokens).
 * The Android emulator reaches the host loopback at 10.0.2.2. Production
 * builds must use HTTPS so credentials never travel in cleartext.
 */
export function resolveApiBaseUrl(
  rawUrl = process.env.EXPO_PUBLIC_API_URL,
  isDev = __DEV__
): string {
  const candidate = (rawUrl ?? (isDev ? "http://10.0.2.2:8000/api/v1" : "")).trim();
  if (!candidate) {
    throw new Error("EXPO_PUBLIC_API_URL must use HTTPS in production builds (got empty value).");
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(
      `EXPO_PUBLIC_API_URL must be a valid ${isDev ? "HTTP(S)" : "HTTPS"} URL (got "${candidate}").`
    );
  }

  if (!isDev && parsed.protocol !== "https:") {
    throw new Error(
      `EXPO_PUBLIC_API_URL must use HTTPS in production builds (got "${candidate}").`
    );
  }

  if (isDev && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`EXPO_PUBLIC_API_URL must use HTTP or HTTPS (got "${candidate}").`);
  }

  if (!/^https?:\/\//i.test(candidate) || !parsed.hostname) {
    throw new Error(`EXPO_PUBLIC_API_URL must include a host (got "${candidate}").`);
  }

  return candidate;
}

export const API_BASE_URL = resolveApiBaseUrl();

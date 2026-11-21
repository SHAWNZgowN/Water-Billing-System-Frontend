/**
 * API base URL resolved from environment configuration. EXPO_PUBLIC_ variables
 * are inlined into the bundle, so this setting stays non-secret (no tokens).
 * The Android emulator reaches the host loopback at 10.0.2.2. Production
 * builds must use HTTPS so credentials never travel in cleartext.
 */
const apiBaseUrl =
  process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:8000/api/v1";

if (!__DEV__ && !apiBaseUrl.startsWith("https:")) {
  throw new Error(
    `EXPO_PUBLIC_API_URL must use HTTPS in production builds (got "${apiBaseUrl}").`
  );
}

export const API_BASE_URL = apiBaseUrl;

/**
 * API base URL resolved from environment configuration. EXPO_PUBLIC_ variables
 * are inlined into the bundle, so this setting stays non-secret (no tokens).
 * The Android emulator reaches the host loopback at 10.0.2.2; requirement:
 * production must use HTTPS.
 * shortcut: no scheme validation, backend contract ticket adds stricter checks
 */
export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:8000/api/v1";

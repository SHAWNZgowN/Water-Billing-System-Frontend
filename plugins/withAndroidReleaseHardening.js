const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

/**
 * Hardens the Android manifest for release builds:
 * - Always disables cloud auto-backup (`android:allowBackup="false"`).
 * - Disallows cleartext HTTP traffic in non-development builds.
 * - Requires an HTTPS `EXPO_PUBLIC_API_URL` for EAS preview and production builds.
 */
function withAndroidReleaseHardening(config) {
  const easProfile = process.env.EAS_BUILD_PROFILE;
  if (easProfile === "preview" || easProfile === "production") {
    const raw = (process.env.EXPO_PUBLIC_API_URL || "").trim();
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(
        `EAS ${easProfile} builds require EXPO_PUBLIC_API_URL to be a valid HTTPS URL.`
      );
    }
    if (parsed.protocol !== "https:" || !/^https:\/\//i.test(raw) || !parsed.hostname) {
      throw new Error(
        `EAS ${easProfile} builds require EXPO_PUBLIC_API_URL to use HTTPS (got "${raw}").`
      );
    }
  }

  return withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$["android:allowBackup"] = "false";

    const isDevBuild =
      easProfile === "development" ||
      process.env.APP_ENV === "development";
    if (!isDevBuild) {
      app.$["android:usesCleartextTraffic"] = "false";
    }
    return mod;
  });
}

module.exports = withAndroidReleaseHardening;

import appConfig from "@/app.json";
import easConfig from "@/eas.json";

const withAndroidReleaseHardening = require("@/plugins/withAndroidReleaseHardening") as (
  config: Record<string, unknown>
) => Record<string, unknown>;

const originalEnv = process.env.EXPO_PUBLIC_API_URL;
const originalEasProfile = process.env.EAS_BUILD_PROFILE;
const originalAppEnv = process.env.APP_ENV;
const originalDev = (globalThis as { __DEV__?: boolean }).__DEV__;

const loadConfig = (apiUrl: string | undefined, dev: boolean) => {
  jest.resetModules();
  (globalThis as { __DEV__?: boolean }).__DEV__ = dev;
  if (apiUrl === undefined) {
    delete process.env.EXPO_PUBLIC_API_URL;
  } else {
    process.env.EXPO_PUBLIC_API_URL = apiUrl;
  }
  return require("@/lib/config") as typeof import("@/lib/config");
};

const restoreEnvVar = (key: string, value: string | undefined) => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

afterEach(() => {
  jest.resetModules();
  (globalThis as { __DEV__?: boolean }).__DEV__ = originalDev;
  restoreEnvVar("EXPO_PUBLIC_API_URL", originalEnv);
  restoreEnvVar("EAS_BUILD_PROFILE", originalEasProfile);
  restoreEnvVar("APP_ENV", originalAppEnv);
});

describe("API_BASE_URL", () => {
  it("allows an http URL in development builds", () => {
    expect(loadConfig("http://10.0.2.2:8000/api/v1", true).API_BASE_URL).toBe(
      "http://10.0.2.2:8000/api/v1"
    );
  });

  it("rejects an http URL in production builds", () => {
    expect(() => loadConfig("http://api.example.com/api/v1", false)).toThrow(
      /must use HTTPS/
    );
  });

  it("allows an https URL in production builds", () => {
    expect(loadConfig("https://api.example.com/api/v1", false).API_BASE_URL).toBe(
      "https://api.example.com/api/v1"
    );
    expect(loadConfig("HTTPS://api.example.com:8443/api/v1", false).API_BASE_URL).toBe(
      "HTTPS://api.example.com:8443/api/v1"
    );
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["whitespace", "   "],
    ["malformed", "not-a-url"],
    ["scheme-only", "https://"],
    ["missing-slashes", "https:api.example.com/api/v1"],
    ["javascript scheme", "javascript:alert(1)"],
    ["file scheme", "file:///etc/passwd"],
    ["ftp scheme", "ftp://api.example.com/api/v1"],
  ])("rejects invalid production URL (%s)", (_label, candidate) => {
    expect(() => loadConfig(candidate, false)).toThrow();
  });

  it("rejects non-HTTP(S) schemes even in development builds", () => {
    expect(() => loadConfig("javascript:alert(1)", true)).toThrow(/HTTP or HTTPS/);
    expect(() => loadConfig("file:///tmp/api", true)).toThrow(/HTTP or HTTPS/);
  });
});

const runHardeningPlugin = async () => {
  const config = withAndroidReleaseHardening({ name: "Water Billing", slug: "water-billing" });
  const mod = (config as { mods: { android: { manifest: (c: unknown) => Promise<unknown> } } })
    .mods.android.manifest;
  const result = (await mod({
    modResults: {
      manifest: {
        application: [{ $: { "android:name": ".MainApplication" } }],
      },
    },
  })) as { modResults: { manifest: { application: { $: Record<string, string> }[] } } };
  return result.modResults.manifest.application[0].$;
};

describe("Android release hardening and EAS build profiles", () => {
  it("disables cloud auto-backup in app.json and registers the release hardening plugin", () => {
    expect(appConfig.expo.android.allowBackup).toBe(false);
    expect(appConfig.expo.plugins).toContain("./plugins/withAndroidReleaseHardening");
  });

  it("sets allowBackup=false and usesCleartextTraffic=false in non-development builds", async () => {
    process.env.EAS_BUILD_PROFILE = "production";
    process.env.EXPO_PUBLIC_API_URL = "https://api.example.com/api/v1";
    delete process.env.APP_ENV;

    const attrs = await runHardeningPlugin();

    expect(attrs["android:allowBackup"]).toBe("false");
    expect(attrs["android:usesCleartextTraffic"]).toBe("false");
  });

  it("keeps allowBackup=false while permitting cleartext traffic in development builds", async () => {
    process.env.EAS_BUILD_PROFILE = "development";

    const attrs = await runHardeningPlugin();

    expect(attrs["android:allowBackup"]).toBe("false");
    expect(attrs["android:usesCleartextTraffic"]).toBeUndefined();
  });

  it("declares EAS preview and production environments and requires HTTPS EXPO_PUBLIC_API_URL", () => {
    expect(easConfig.build.preview.environment).toBe("preview");
    expect(easConfig.build.production.environment).toBe("production");
    expect("EXPO_PUBLIC_API_URL" in easConfig.build.preview.env).toBe(false);
    expect("EXPO_PUBLIC_API_URL" in easConfig.build.production.env).toBe(false);

    for (const profile of ["preview", "production"]) {
      process.env.EAS_BUILD_PROFILE = profile;
      delete process.env.EXPO_PUBLIC_API_URL;
      expect(() =>
        withAndroidReleaseHardening({ name: "Water Billing", slug: "water-billing" })
      ).toThrow(/require EXPO_PUBLIC_API_URL/);

      process.env.EXPO_PUBLIC_API_URL = "http://api.example.com/api/v1";
      expect(() =>
        withAndroidReleaseHardening({ name: "Water Billing", slug: "water-billing" })
      ).toThrow(/use HTTPS/);
    }
  });
});

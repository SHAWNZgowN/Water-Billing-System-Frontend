const originalEnv = process.env.EXPO_PUBLIC_API_URL;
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

afterEach(() => {
  jest.resetModules();
  (globalThis as { __DEV__?: boolean }).__DEV__ = originalDev;
  if (originalEnv === undefined) {
    delete process.env.EXPO_PUBLIC_API_URL;
  } else {
    process.env.EXPO_PUBLIC_API_URL = originalEnv;
  }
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
  });
});

import { ApiClient, ApiError, SessionExpiredError } from "@/lib/api/client";
import { classifyFailure } from "@/lib/sync/coordinator";
import type { TokenStore } from "@/lib/api/tokenStore";

class FakeTokenStore implements TokenStore {
  refreshToken: string | null = null;

  async getRefreshToken() {
    return this.refreshToken;
  }

  async setRefreshToken(token: string) {
    this.refreshToken = token;
  }

  async clear() {
    this.refreshToken = null;
  }
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("ApiClient", () => {
  it("obtains tokens, stores only refresh, and attaches the access token", async () => {
    const store = new FakeTokenStore();
    const seen: RequestInit[] = [];
    const fetcher: typeof fetch = async (_input, init) => {
      seen.push(init ?? {});
      return seen.length === 1
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(200, { ok: true });
    };
    const client = new ApiClient("https://api.test/api/v1", store, fetcher);

    await client.signIn({ username: "reader", password: "secret" });
    await client.request("/work/");

    expect(store.refreshToken).toBe("refresh-1");
    expect(seen[1]?.headers).toBeInstanceOf(Headers);
    expect(new Headers(seen[1]?.headers).get("Authorization")).toBe("Bearer access-1");
  });

  it("refreshes once and replays the original request", async () => {
    const store = new FakeTokenStore();
    store.refreshToken = "refresh-1";
    const urls: string[] = [];
    let workRequests = 0;
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/token/")) {
        return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
      }
      if (url.endsWith("/token/refresh/")) {
        return jsonResponse(200, { access: "access-2" });
      }
      workRequests += 1;
      return workRequests === 1
        ? jsonResponse(401, { detail: "expired" })
        : jsonResponse(200, { ok: true });
    };
    const client = new ApiClient("https://api.test/api/v1", store, fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    await expect(client.request("/work/")).resolves.toEqual({ ok: true });
    expect(urls.filter((url) => url.endsWith("/token/refresh/"))).toHaveLength(1);
    expect(workRequests).toBe(2);
  });

  it("clears session and notifies the app when refresh is rejected", async () => {
    const store = new FakeTokenStore();
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/token/refresh/")) {
        return jsonResponse(401, { detail: "Token is expired" });
      }
      return url.endsWith("/token/")
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(401, { detail: "expired" });
    };
    const client = new ApiClient("https://api.test/api/v1", store, fetcher);
    const onSessionExpired = jest.fn();
    client.setSessionExpiredHandler(onSessionExpired);
    await client.signIn({ username: "reader", password: "secret" });

    await expect(client.request("/work/")).rejects.toBeInstanceOf(SessionExpiredError);
    expect(store.refreshToken).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it("restores a session from the saved refresh token", async () => {
    const store = new FakeTokenStore();
    store.refreshToken = "refresh-1";
    const fetcher: typeof fetch = async () => jsonResponse(200, { access: "access-2" });
    const client = new ApiClient("https://api.test/api/v1", store, fetcher);

    await expect(client.restoreSession()).resolves.toBe(true);
    await expect(client.request("/work/")).resolves.toEqual({ access: "access-2" });
  });

  it("clears the local session on logout", async () => {
    const store = new FakeTokenStore();
    const fetcher: typeof fetch = async () =>
      jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
    const client = new ApiClient("https://api.test/api/v1", store, fetcher);
    await client.signIn({ username: "reader", password: "secret" });
    await client.signOut();

    expect(store.refreshToken).toBeNull();
    await expect(client.request("/work/")).rejects.toBeInstanceOf(SessionExpiredError);
  });

  it("retries the refresh after an offline relaunch leaves no access token", async () => {
    const store = new FakeTokenStore();
    store.refreshToken = "refresh-1";
    let refreshAttempts = 0;
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/token/refresh/")) {
        refreshAttempts += 1;
        if (refreshAttempts === 1) throw new TypeError("Network request failed");
        return jsonResponse(200, { access: "access-2" });
      }
      return jsonResponse(200, { ok: true });
    };
    const client = new ApiClient("https://api.test/api/v1", store, fetcher);

    // Offline relaunch: restore fails with a network error and keeps its tokens.
    await expect(client.restoreSession()).rejects.toBeInstanceOf(TypeError);

    await expect(client.request("/work/")).resolves.toEqual({ ok: true });
    expect(store.refreshToken).toBe("refresh-1");
    expect(refreshAttempts).toBe(2);
  });

  it("logs out when a restore-pending refresh is rejected by the server", async () => {
    const store = new FakeTokenStore();
    store.refreshToken = "expired-refresh";
    const fetcher: typeof fetch = async (input) => {
      if (String(input).endsWith("/token/refresh/")) {
        return jsonResponse(401, { detail: "Token is expired" });
      }
      return jsonResponse(200, { ok: true });
    };
    const client = new ApiClient("https://api.test/api/v1", store, fetcher);
    const onSessionExpired = jest.fn();
    client.setSessionExpiredHandler(onSessionExpired);

    await expect(client.request("/work/")).rejects.toBeInstanceOf(SessionExpiredError);
    expect(store.refreshToken).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it("aborts hung auth, JSON API, multipart upload, and image requests and surfaces retryable errors", async () => {
    const hungFetch = (): typeof fetch => (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" })),
          { once: true }
        );
      });

    // 1. Auth (/token/)
    const authClient = new ApiClient(
      "https://api.test/api/v1",
      new FakeTokenStore(),
      hungFetch(),
      undefined,
      25
    );
    const authError = await authClient
      .signIn({ username: "reader", password: "secret" })
      .catch((cause) => cause);
    expect(authError).toBeInstanceOf(Error);
    expect(authError).not.toBeInstanceOf(ApiError);
    expect(classifyFailure(authError)).toBe("retryable");

    // Helper for authenticated client where /token/ succeeds and subsequent requests hang.
    const hungImageCache = {
      download: (_readingId: number, _url: string, _headers: Record<string, string>, signal?: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" })),
            { once: true }
          );
        }),
      clear: async () => {},
    };
    const makeHungAuthedClient = async () => {
      let authed = false;
      const fetcher: typeof fetch = (input, init) => {
        if (!authed && String(input).endsWith("/token/")) {
          authed = true;
          return Promise.resolve(jsonResponse(200, { access: "access-1", refresh: "refresh-1" }));
        }
        return hungFetch()(input, init);
      };
      const client = new ApiClient(
        "https://api.test/api/v1",
        new FakeTokenStore(),
        fetcher,
        hungImageCache,
        25
      );
      await client.signIn({ username: "reader", password: "secret" });
      return client;
    };

    // 2. JSON API
    const jsonClient = await makeHungAuthedClient();
    const jsonError = await jsonClient.listWorklist().catch((cause) => cause);
    expect(jsonError).toBeInstanceOf(Error);
    expect(jsonError).not.toBeInstanceOf(ApiError);
    expect(classifyFailure(jsonError)).toBe("retryable");

    // 3. Multipart upload
    const multipartClient = await makeHungAuthedClient();
    const multipartError = await multipartClient
      .submitReading({
        account_number: "ACC-2026-002",
        meter_serial_number: "MTR-2026-002",
        billing_period: "2026-01",
        reading_date: "2026-01-15",
        current_reading: "150.500",
        meter_condition: "normal",
        remarks: "",
        client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
        image_uri: "file://documents/meter-photos/uuid.jpg",
      })
      .catch((cause) => cause);
    expect(multipartError).toBeInstanceOf(Error);
    expect(multipartError).not.toBeInstanceOf(ApiError);
    expect(classifyFailure(multipartError)).toBe("retryable");

    // 4. Image download
    const imageClient = await makeHungAuthedClient();
    const imageError = await imageClient.readingImage(42).catch((cause) => cause);
    expect(imageError).toBeInstanceOf(Error);
    expect(imageError).not.toBeInstanceOf(ApiError);
    expect(classifyFailure(imageError)).toBe("retryable");
  });
});

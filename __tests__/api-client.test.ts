import { ApiClient, SessionExpiredError } from "@/lib/api/client";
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
});

import React from "react";
import { render, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { NetInfoState } from "@react-native-community/netinfo";
import { ApiClient } from "@/lib/api/client";
import type { TokenStore } from "@/lib/api/tokenStore";
import type {
  ReadingHistoryEntry,
  ReadingSubmission,
  ReadingSubmissionResponse,
  WorklistAssignment,
  WorklistStop,
} from "@/lib/api/types";
import { AuthProvider } from "@/lib/auth/AuthProvider";
import { OFFLINE_RELAUNCH_NOTICE, SessionLifecycle } from "@/lib/auth/sessionLifecycle";
import type { ReadingImageCache } from "@/lib/readings/imageCache";
import { SubmissionCoordinator } from "@/lib/sync/coordinator";
import { createMemoryQueue } from "@/lib/sync/queue";
import {
  READINGS_QUERY_KEY,
  SubmissionSyncProvider,
  WORKLIST_QUERY_KEY,
} from "@/lib/sync/SyncProvider";
import type { CachedWorklist, WorklistCache } from "@/lib/worklist/cache";
import Work from "@/app/(tabs)/work";

jest.mock("expo-router", () => {
  const ReactActual = require("react");
  return {
    useFocusEffect: (callback: () => void | (() => void)) => {
      ReactActual.useEffect(() => callback(), [callback]);
    },
    useRouter: () => ({
      push: jest.fn(),
      navigate: jest.fn(),
      replace: jest.fn(),
      back: jest.fn(),
    }),
  };
});

class FakeTokenStore implements TokenStore {
  refreshToken: string | null = null;
  sessionUser: string | null = null;
  failRead = false;

  async getRefreshToken() {
    if (this.failRead) throw new Error("SecureStore unavailable");
    return this.refreshToken;
  }

  async setRefreshToken(token: string) {
    this.refreshToken = token;
  }

  async getSessionUser() {
    if (this.failRead) throw new Error("SecureStore unavailable");
    return this.sessionUser;
  }

  async setSessionUser(userId: string) {
    this.sessionUser = userId;
  }

  async clear() {
    this.refreshToken = null;
    this.sessionUser = null;
  }
}

class FakeWorklistCache implements WorklistCache {
  value: CachedWorklist | null = null;
  clearCount = 0;

  async load() {
    return this.value;
  }

  async save(assignments: WorklistAssignment[], fetchedAt: number) {
    this.value = { assignments, fetchedAt };
  }

  async clear() {
    this.clearCount += 1;
    this.value = null;
  }
}

class FakeImageCache implements ReadingImageCache {
  files = new Map<number, string>();
  clearCount = 0;

  async download(
    readingId: number,
    _url: string,
    _headers: Record<string, string>,
    _signal?: AbortSignal
  ) {
    const uri = `file:///cache/reading-images/${readingId}.jpg`;
    this.files.set(readingId, uri);
    return uri;
  }

  async clear() {
    this.clearCount += 1;
    this.files.clear();
  }
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const makeStop = (accountNumber: string, customerName: string): WorklistStop => ({
  route_stop_id: 101,
  sequence: 1,
  account_number: accountNumber,
  customer_name: customerName,
  address: "12 Rizal Street",
  barangay: "Poblacion",
  account_status: "active",
  meter_serial_number: `MTR-${accountNumber}`,
  meter_initial_reading: "100.000",
  meter_is_active: true,
  is_writable: true,
  previous_reading: "110.000",
  reading_state: "not_started",
  reading_id: null,
  current_reading: null,
  consumption: null,
  is_abnormal: false,
  meter_condition: null,
  has_image: false,
  image_url: null,
});

const makeAssignment = (routeName: string, accountNumber: string, customerName: string): WorklistAssignment => ({
  assignment_id: 42,
  route_id: 7,
  route_name: routeName,
  route_code: "R-007",
  billing_period: "2026-01",
  status: "active",
  total_stops: 1,
  completed_stops: 0,
  remaining_stops: 1,
  stops: [makeStop(accountNumber, customerName)],
});

const makeHistory = (accountNumber: string): ReadingHistoryEntry => ({
  reading_id: 55,
  status: "pending",
  account_number: accountNumber,
  meter_serial_number: `MTR-${accountNumber}`,
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "120.500",
  previous_reading: "110.000",
  consumption: "10.500",
  is_abnormal: false,
  meter_condition: "normal",
  route_stop_id: 101,
  remarks: "",
  rejection_reason: "",
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  is_billable: false,
  has_image: false,
  image_url: null,
});

const ALICE_SUBMISSION: ReadingSubmission = {
  account_number: "ACC-ALICE-001",
  meter_serial_number: "MTR-ACC-ALICE-001",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "125.000",
  meter_condition: "normal",
  remarks: "Alice reading",
  client_submission_id: "11111111-1111-4111-8111-111111111111",
};

const SUBMISSION_RESPONSE: ReadingSubmissionResponse = {
  reading_id: 501,
  status: "pending",
  account_number: "ACC-ALICE-001",
  meter_serial_number: "MTR-ACC-ALICE-001",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "125.000",
  previous_reading: "110.000",
  consumption: "15.000",
  is_abnormal: false,
  meter_condition: "normal",
  route_stop_id: 101,
  remarks: "Alice reading",
  tariff: null,
  estimated_amount: "125.00",
  breakdown: [],
  client_submission_id: ALICE_SUBMISSION.client_submission_id,
  idempotent_replay: false,
  meter_image: null,
};

const offlineNetInfo = {
  fetch: async () => ({ isConnected: false }) as NetInfoState,
  addEventListener: () => () => {},
};

describe("SessionLifecycle seam", () => {
  it("clears query caches, disk caches, sync UI state, and retry timers on signOut", async () => {
    const tokenStore = new FakeTokenStore();
    const worklistCache = new FakeWorklistCache();
    const imageCache = new FakeImageCache();
    const queue = createMemoryQueue();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const scheduledTimers = new Map<number, () => void>();
    let nextTimerId = 1;
    let offline = false;

    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/token/")) {
        return jsonResponse(200, { access: "access-alice", refresh: "refresh-alice" });
      }
      if (offline) throw new TypeError("Network request failed");
      return jsonResponse(200, []);
    };

    const client = new ApiClient("https://api.test/api/v1", tokenStore, fetcher, imageCache);
    const coordinator = new SubmissionCoordinator({
      queue,
      submit: (payload) => client.submitReading(payload),
      getOwnerId: () => client.getSessionUserId(),
      schedule: (cb) => {
        const id = nextTimerId++;
        scheduledTimers.set(id, cb);
        return id;
      },
      cancelSchedule: (handle) => {
        scheduledTimers.delete(handle as number);
      },
    });

    const resetSyncUi = jest.fn(() => {
      coordinator.cancelScheduled();
    });

    const lifecycle = new SessionLifecycle({
      apiClient: client,
      queryClient,
      worklistCache,
      imageCache,
      onResetSync: resetSyncUi,
    });
    lifecycle.attach();

    await lifecycle.signIn({ username: "alice", password: "secret" });
    queryClient.setQueryData(WORKLIST_QUERY_KEY, {
      assignments: [makeAssignment("Alice Route", "ACC-ALICE-001", "Alice Customer")],
      stale: false,
      cachedFetchedAt: null,
    });
    queryClient.setQueryData(READINGS_QUERY_KEY, [makeHistory("ACC-ALICE-001")]);
    queryClient.setQueryData(["reading-image", 55], "file:///cache/reading-images/55.jpg");
    await worklistCache.save([makeAssignment("Alice Route", "ACC-ALICE-001", "Alice Customer")], 1000);
    await imageCache.download(55, "https://api.test/api/v1/plumber/readings/55/image/", {
      Authorization: "Bearer token",
    });

    // Queue a failing submission so a retry timer is scheduled.
    offline = true;
    await coordinator.save(ALICE_SUBMISSION);
    await waitFor(() => expect(scheduledTimers.size).toBe(1));

    await lifecycle.signOut();

    expect(tokenStore.refreshToken).toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(worklistCache.value).toBeNull();
    expect(worklistCache.clearCount).toBeGreaterThanOrEqual(1);
    expect(imageCache.files.size).toBe(0);
    expect(imageCache.clearCount).toBeGreaterThanOrEqual(1);
    expect(resetSyncUi).toHaveBeenCalled();
    expect(scheduledTimers.size).toBe(0);
    expect(lifecycle.getState().status).toBe("signed-out");
  });

  it("clears caches, files, and retry timers on server-confirmed 401 expiry", async () => {
    const tokenStore = new FakeTokenStore();
    const worklistCache = new FakeWorklistCache();
    const imageCache = new FakeImageCache();
    const queue = createMemoryQueue();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const scheduledTimers = new Map<number, () => void>();
    let nextTimerId = 1;
    let expireAuth = false;

    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/token/")) {
        return jsonResponse(200, { access: "access-alice", refresh: "refresh-alice" });
      }
      if (expireAuth) {
        return jsonResponse(401, { detail: "Token is invalid or expired" });
      }
      throw new TypeError("Network request failed");
    };

    const client = new ApiClient("https://api.test/api/v1", tokenStore, fetcher, imageCache);
    const coordinator = new SubmissionCoordinator({
      queue,
      submit: (payload) => client.submitReading(payload),
      getOwnerId: () => client.getSessionUserId(),
      schedule: (cb) => {
        const id = nextTimerId++;
        scheduledTimers.set(id, cb);
        return id;
      },
      cancelSchedule: (handle) => {
        scheduledTimers.delete(handle as number);
      },
    });

    const lifecycle = new SessionLifecycle({
      apiClient: client,
      queryClient,
      worklistCache,
      imageCache,
      onResetSync: () => coordinator.cancelScheduled(),
    });
    lifecycle.attach();

    await lifecycle.signIn({ username: "alice", password: "secret" });
    queryClient.setQueryData(WORKLIST_QUERY_KEY, { assignments: [], stale: false, cachedFetchedAt: null });
    await worklistCache.save([makeAssignment("Alice Route", "ACC-ALICE-001", "Alice Customer")], 1000);
    await imageCache.download(55, "https://api.test/api/v1/plumber/readings/55/image/", {
      Authorization: "Bearer token",
    });

    await coordinator.save(ALICE_SUBMISSION);
    await waitFor(() => expect(scheduledTimers.size).toBe(1));

    // Trigger 401 expiry on an authenticated request.
    expireAuth = true;
    await expect(client.listWorklist()).rejects.toThrow(/expired/i);

    await waitFor(() => expect(lifecycle.getState().status).toBe("signed-out"));
    expect(lifecycle.getState().message).toMatch(/session expired/i);
    expect(tokenStore.refreshToken).toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(worklistCache.value).toBeNull();
    expect(imageCache.files.size).toBe(0);
    expect(scheduledTimers.size).toBe(0);
  });

  it("isolates caches and queued submissions across a user switch on a shared device", async () => {
    const tokenStore = new FakeTokenStore();
    const worklistCache = new FakeWorklistCache();
    const imageCache = new FakeImageCache();
    const queue = createMemoryQueue();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const uploadedSubmissions: { auth: string | null; body: ReadingSubmission }[] = [];
    let offline = false;

    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/token/")) {
        const creds = JSON.parse(String(init?.body)) as { username: string };
        return jsonResponse(200, {
          access: `access-${creds.username}`,
          refresh: `refresh-${creds.username}`,
        });
      }
      if (offline) throw new TypeError("Network request failed");
      const auth = new Headers(init?.headers).get("Authorization");
      if (url.endsWith("/plumber/worklist/")) {
        return jsonResponse(
          200,
          auth === "Bearer access-alice"
            ? [makeAssignment("Alice Route", "ACC-ALICE-001", "Alice Customer")]
            : [makeAssignment("Bob Route", "ACC-BOB-001", "Bob Customer")]
        );
      }
      if (url.endsWith("/plumber/readings/")) {
        return jsonResponse(
          200,
          auth === "Bearer access-alice"
            ? [makeHistory("ACC-ALICE-001")]
            : [makeHistory("ACC-BOB-001")]
        );
      }
      if (url.endsWith("/plumber/submission/")) {
        uploadedSubmissions.push({
          auth,
          body: JSON.parse(String(init?.body)) as ReadingSubmission,
        });
        return jsonResponse(201, SUBMISSION_RESPONSE);
      }
      return jsonResponse(404, { detail: "Not found" });
    };

    const client = new ApiClient("https://api.test/api/v1", tokenStore, fetcher, imageCache);
    const coordinator = new SubmissionCoordinator({
      queue,
      submit: (payload) => client.submitReading(payload),
      getOwnerId: () => client.getSessionUserId(),
      schedule: () => 1,
      cancelSchedule: () => {},
    });
    const lifecycle = new SessionLifecycle({
      apiClient: client,
      queryClient,
      worklistCache,
      imageCache,
      onResetSync: () => coordinator.cancelScheduled(),
    });
    lifecycle.attach();

    // 1. Alice signs in, caches worklist & photo, then queues an offline reading.
    await lifecycle.signIn({ username: "alice", password: "secret" });
    const aliceWork = await client.listWorklist();
    await worklistCache.save(aliceWork, 1000);
    await imageCache.download(55, "https://api.test/api/v1/plumber/readings/55/image/", {
      Authorization: "Bearer token",
    });

    offline = true;
    const savedOffline = await coordinator.save(ALICE_SUBMISSION);
    expect(savedOffline.status).toBe("queued");

    // 2. Alice signs out, Bob signs in online.
    await lifecycle.signOut();
    offline = false;
    await lifecycle.signIn({ username: "bob", password: "secret" });

    // Bob never sees Alice's cached files or queued submissions, and sync never uploads Alice's reading under Bob's JWT.
    expect(worklistCache.value).toBeNull();
    expect(imageCache.files.size).toBe(0);
    await expect(coordinator.list()).resolves.toEqual([]);
    await coordinator.sync({ force: true });
    expect(uploadedSubmissions).toEqual([]);

    // 3. When Alice signs back in later, Alice's queued reading uploads under Alice's JWT.
    await lifecycle.signOut();
    await lifecycle.signIn({ username: "alice", password: "secret" });
    await coordinator.sync({ force: true });
    expect(uploadedSubmissions).toHaveLength(1);
    expect(uploadedSubmissions[0]?.auth).toBe("Bearer access-alice");
    expect(uploadedSubmissions[0]?.body.account_number).toBe("ACC-ALICE-001");
  });

  it("stays signed in offline only on network refresh failure and shows the offline notice in the workspace", async () => {
    const tokenStore = new FakeTokenStore();
    tokenStore.refreshToken = "refresh-alice";
    tokenStore.sessionUser = "alice";
    const worklistCache = new FakeWorklistCache();
    await worklistCache.save([makeAssignment("Alice Route", "ACC-ALICE-001", "Alice Customer")], 1000);
    const imageCache = new FakeImageCache();
    const queue = createMemoryQueue();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });

    const offlineFetch: typeof fetch = async () => {
      throw new TypeError("Network request failed");
    };
    const client = new ApiClient("https://api.test/api/v1", tokenStore, offlineFetch, imageCache);

    const screen = await render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider client={client} worklistCache={worklistCache} imageCache={imageCache}>
          <SubmissionSyncProvider
            client={client}
            queue={queue}
            worklistCache={worklistCache}
            netInfo={offlineNetInfo}
          >
            <Work />
          </SubmissionSyncProvider>
        </AuthProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByText(OFFLINE_RELAUNCH_NOTICE)).toBeTruthy());
    expect(screen.getByText("Alice Route")).toBeTruthy();
    expect(screen.getByText("Offline")).toBeTruthy();
  });

  it("transitions cleanly to signed-out on secure-store read failures and non-network HTTP errors", async () => {
    const worklistCache = new FakeWorklistCache();
    const imageCache = new FakeImageCache();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    // Case 1: SecureStore read failure.
    const failingStore = new FakeTokenStore();
    failingStore.failRead = true;
    const storeFailClient = new ApiClient(
      "https://api.test/api/v1",
      failingStore,
      async () => jsonResponse(200, { access: "access-1" }),
      imageCache
    );
    const storeFailLifecycle = new SessionLifecycle({
      apiClient: storeFailClient,
      queryClient,
      worklistCache,
      imageCache,
    });
    const storeFailState = await storeFailLifecycle.restore();
    expect(storeFailState.status).toBe("signed-out");
    expect(storeFailState.offlineNotice).toBeNull();

    // Case 2: Non-network HTTP 500 error during refresh.
    const serverErrorStore = new FakeTokenStore();
    serverErrorStore.refreshToken = "refresh-alice";
    const serverErrorClient = new ApiClient(
      "https://api.test/api/v1",
      serverErrorStore,
      async () => jsonResponse(500, { detail: "Internal server error" }),
      imageCache
    );
    const serverErrorLifecycle = new SessionLifecycle({
      apiClient: serverErrorClient,
      queryClient,
      worklistCache,
      imageCache,
    });
    const serverErrorState = await serverErrorLifecycle.restore();
    expect(serverErrorState.status).toBe("signed-out");
    expect(serverErrorState.offlineNotice).toBeNull();
  });
});

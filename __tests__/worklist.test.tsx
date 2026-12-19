import { fireEvent, render, renderHook, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ApiClient } from "@/lib/api/client";
import type { TokenStore } from "@/lib/api/tokenStore";
import type { WorklistAssignment, WorklistStop } from "@/lib/api/types";
import type { QueuedSubmission } from "@/lib/sync/queue";
import { useWorklist, type WorklistResult } from "@/lib/worklist/useWorklist";
import type { CachedWorklist } from "@/lib/worklist/cache";
import { WorkScreen } from "@/app/(tabs)/work";

// Fresh client per render so tests share no query cache.
const wrapper = ({ children }: { children: React.ReactNode }) => {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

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

class InMemoryCache {
  value: CachedWorklist | null = null;

  async load() {
    return this.value;
  }

  async save(assignments: WorklistAssignment[], fetchedAt: number) {
    this.value = { assignments, fetchedAt };
  }

  async clear() {
    this.value = null;
  }
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const assignmentResponse = (body: unknown): typeof fetch =>
  async (input) => {
    const url = String(input);
    if (url.endsWith("/token/")) {
      return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
    }
    return jsonResponse(200, body);
  };

const makeClient = (fetcher: typeof fetch) =>
  new ApiClient("https://api.test/api/v1", new FakeTokenStore(), fetcher);

const stop = (overrides: Partial<WorklistStop> = {}): WorklistStop => ({
  route_stop_id: 101,
  sequence: 1,
  account_number: "ACC-2026-001",
  customer_name: "Maria Santos",
  address: "12 Rizal Street",
  barangay: "Poblacion",
  account_status: "active",
  meter_serial_number: "MTR-2026-001",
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
  ...overrides,
});

const representative: WorklistAssignment[] = [
  {
    assignment_id: 42,
    route_id: 7,
    route_name: "Poblacion North",
    route_code: "R-007",
    billing_period: "2026-01",
    status: "active",
    total_stops: 2,
    completed_stops: 1,
    remaining_stops: 1,
    stops: [
      stop({
        route_stop_id: 101,
        sequence: 1,
        is_writable: false,
        reading_state: "pending",
        reading_id: 555,
        current_reading: "120.500",
        consumption: "10.500",
        meter_condition: "normal",
        has_image: true,
        image_url: "/api/v1/plumber/readings/555/image/",
      }),
      stop({
        route_stop_id: 102,
        sequence: 2,
        account_number: "ACC-2026-002",
        customer_name: "Jose Cruz",
        address: "48 Mabini Street",
        meter_serial_number: "MTR-2026-002",
        meter_initial_reading: "40.000",
        previous_reading: "145.000",
      }),
    ],
  },
];

const readyResult = (overrides: Partial<WorklistResult> = {}): WorklistResult => ({
  status: "ready",
  assignments: representative,
  stale: false,
  online: true,
  fetchedAt: 1700000000000,
  error: null,
  refresh: () => {},
  ...overrides,
});

const failedDraft = (overrides: Partial<QueuedSubmission> = {}): QueuedSubmission => ({
  clientSubmissionId: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  payload: {
    account_number: "ACC-2026-002",
    meter_serial_number: "MTR-2026-002",
    billing_period: "2026-01",
    reading_date: "2026-01-15",
    current_reading: "150.500",
    meter_condition: "normal",
    remarks: "",
    client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  },
  status: "needs_attention",
  attempts: 1,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  nextAttemptAt: 1700000000000,
  lastError: "Reading already exists.",
  lastErrorStatus: 400,
  serverReadingId: null,
  ...overrides,
});

describe("useWorklist through the seam", () => {
  it("returns empty assignments and caches them", async () => {
    const cache = new InMemoryCache();
    const client = makeClient(assignmentResponse([]));
    await client.signIn({ username: "reader", password: "secret" });
    const hook = await renderHook(() => useWorklist(client, cache), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.assignments).toEqual([]);
    expect(hook.result.current.stale).toBe(false);
    expect(hook.result.current.online).toBe(true);
    expect(cache.value?.assignments).toEqual([]);
  });

  it("preserves server progress totals and completed-stop reading state", async () => {
    const cache = new InMemoryCache();
    const client = makeClient(assignmentResponse(representative));
    await client.signIn({ username: "reader", password: "secret" });
    const hook = await renderHook(() => useWorklist(client, cache), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    const [entry] = hook.result.current.assignments;
    expect(entry.total_stops).toBe(2);
    expect(entry.completed_stops).toBe(1);
    expect(entry.remaining_stops).toBe(1);
    expect(entry.stops[0].reading_state).toBe("pending");
    expect(entry.stops[0].current_reading).toBe("120.500");
    expect(entry.stops[1].reading_state).toBe("not_started");
  });

  it("keeps the current list visible during a background refresh", async () => {
    const cache = new InMemoryCache();
    const client = makeClient(assignmentResponse(representative));
    await client.signIn({ username: "reader", password: "secret" });
    const hook = await renderHook(() => useWorklist(client, cache), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));

    hook.result.current.refresh();
    // No spinner replay: refreshes keep the list mounted for the entrance
    // stagger contract (first entry / genuinely new list only).
    expect(hook.result.current.status).toBe("ready");
    expect(hook.result.current.assignments).toEqual(representative);

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.assignments).toEqual(representative);
  });

  it("serves the cached worklist with a stale marker when offline", async () => {
    const cache = new InMemoryCache();
    cache.value = { assignments: representative, fetchedAt: 1700000000000 };
    const offlineFetch: typeof fetch = async (input) => {
      if (String(input).endsWith("/token/")) {
        return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
      }
      throw new TypeError("Network request failed");
    };
    const client = makeClient(offlineFetch);
    await client.signIn({ username: "reader", password: "secret" });
    cache.value = { assignments: representative, fetchedAt: 1700000000000 };

    const hook = await renderHook(() => useWorklist(client, cache), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.assignments).toEqual(representative);
    expect(hook.result.current.stale).toBe(true);
    expect(hook.result.current.online).toBe(false);
    expect(hook.result.current.fetchedAt).toBe(1700000000000);
  });

  it("shows an error when offline with no cached worklist", async () => {
    const cache = new InMemoryCache();
    const offlineFetch: typeof fetch = async (input) => {
      if (String(input).endsWith("/token/")) {
        return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
      }
      throw new TypeError("Network request failed");
    };
    const client = makeClient(offlineFetch);
    await client.signIn({ username: "reader", password: "secret" });
    const hook = await renderHook(() => useWorklist(client, cache), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.error).toMatch(/offline/i);
    expect(hook.result.current.online).toBe(false);
  });

  it("shows an error instead of stale data on an HTTP failure", async () => {
    const cache = new InMemoryCache();
    cache.value = { assignments: representative, fetchedAt: 1700000000000 };
    const failingFetch: typeof fetch = async (input) => {
      if (String(input).endsWith("/token/")) {
        return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
      }
      return jsonResponse(500, { detail: "Server error" });
    };
    const client = makeClient(failingFetch);
    await client.signIn({ username: "reader", password: "secret" });
    const hook = await renderHook(() => useWorklist(client, cache), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.stale).toBe(false);
  });
});

describe("Work screen", () => {
  it("shows assignment cards with route identity and server counts", async () => {
    const screen = await render(<WorkScreen result={readyResult()} />);

    expect(screen.getByText("Poblacion North")).toBeTruthy();
    expect(screen.getByText(/R-007/)).toBeTruthy();
    expect(screen.getByText(/Period 2026-01/)).toBeTruthy();
    expect(screen.getByText(/Total 2/)).toBeTruthy();
    expect(screen.getByText(/Completed 1/)).toBeTruthy();
    expect(screen.getByText(/Remaining 1/)).toBeTruthy();
    expect(screen.getByText("Online")).toBeTruthy();
  });

  it("opens an assignment as ordered stops with identity and reading state", async () => {
    const screen = await render(<WorkScreen result={readyResult()} />);

    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    expect(screen.getByText(/Maria Santos/)).toBeTruthy();
    expect(screen.getByText(/Jose Cruz/)).toBeTruthy();
    expect(screen.getByText(/12 Rizal Street/)).toBeTruthy();
    expect(screen.getAllByText(/Poblacion/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/active/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/MTR-2026-001/)).toBeTruthy();
    expect(screen.getByText(/Pending/)).toBeTruthy();
    expect(screen.getByText(/Not started/)).toBeTruthy();
    expect(screen.getByText(/Not writable/)).toBeTruthy();
  });

  it("opens a stop with previous and current reading state", async () => {
    const screen = await render(<WorkScreen result={readyResult()} />);

    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    await fireEvent.press(screen.getByLabelText(/^Stop 1:/));
    expect(screen.getByText(/Previous reading: 110\.000/)).toBeTruthy();
    expect(screen.getByText(/Current reading: 120\.500/)).toBeTruthy();
    expect(screen.getByText(/Review status: Pending/)).toBeTruthy();
    expect(screen.getByText(/Not writable for this period\./)).toBeTruthy();
  });

  it("renders empty, loading, and error states in field language", async () => {
    const empty = await render(<WorkScreen result={readyResult({ assignments: [] })} />);
    expect(empty.getByText(/No assignments for this period\./)).toBeTruthy();
    await empty.unmount();

    const loading = await render(
      <WorkScreen result={readyResult({ status: "loading", assignments: [] })} />
    );
    expect(loading.getByLabelText("Loading your work")).toBeTruthy();
    expect(loading.getByText("Loading your work\u2026")).toBeTruthy();
    expect(loading.queryByText(/\\u2026/)).toBeNull();
    await loading.unmount();

    const failing = await render(
      <WorkScreen result={readyResult({ status: "error", error: "Couldn't load your work. Check your connection and try again." })} />
    );
    expect(failing.getByText(/Couldn't load your work/)).toBeTruthy();
    expect(failing.getByLabelText("Try again")).toBeTruthy();
  });

  it("lets the reader reopen a needs-attention draft from its stop", async () => {
    const onOpenCapture = jest.fn();
    const draft = failedDraft();
    const screen = await render(
      <WorkScreen result={readyResult()} queued={[draft]} onOpenCapture={onOpenCapture} />
    );

    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    await fireEvent.press(screen.getByLabelText(/^Stop 2:/));
    expect(screen.getByText(/Needs attention/)).toBeTruthy();
    expect(screen.getByText(/The server rejected this reading/)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Fix reading"));

    expect(onOpenCapture).toHaveBeenCalledWith(
      expect.objectContaining({ assignment_id: 42 }),
      expect.objectContaining({ route_stop_id: 102 }),
      draft.payload
    );
  });

  it("hides capture while a draft is queued or in conflict", async () => {
    for (const status of ["queued", "conflict"] as const) {
      const screen = await render(
        <WorkScreen result={readyResult()} queued={[failedDraft({ status })]} />
      );
      await fireEvent.press(screen.getByLabelText(/^Assignment /));
      await fireEvent.press(screen.getByLabelText(/^Stop 2:/));

      expect(screen.queryByLabelText("Record reading")).toBeNull();
      expect(screen.queryByLabelText("Fix reading")).toBeNull();
      await screen.unmount();
    }
  });

  it("marks cached work as offline and stale", async () => {
    const screen = await render(
      <WorkScreen result={readyResult({ stale: true, online: false })} />
    );

    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.getByText(/Showing saved work/)).toBeTruthy();
  });

  it("virtualizes long stop lists with O(1) queued badges and no per-row Reanimated shared values", async () => {
    const Reanimated = require("react-native-reanimated") as {
      useSharedValue: (initial: unknown) => { value: unknown };
    };
    const sharedValueSpy = jest.spyOn(Reanimated, "useSharedValue");

    const stops = Array.from({ length: 120 }, (_, i) =>
      stop({
        route_stop_id: 1000 + i,
        sequence: i + 1,
        account_number: `ACC-2026-${String(i + 1).padStart(3, "0")}`,
        customer_name: `Customer ${i + 1}`,
      })
    );
    const largeAssignment: WorklistAssignment = {
      ...representative[0],
      total_stops: stops.length,
      completed_stops: 0,
      remaining_stops: stops.length,
      stops,
    };
    const matchingQueued = failedDraft({
      clientSubmissionId: "sub-match",
      status: "queued",
      payload: {
        ...failedDraft().payload,
        account_number: "ACC-2026-002",
        billing_period: "2026-01",
      },
    });
    const wrongPeriodQueued = failedDraft({
      clientSubmissionId: "sub-other-period",
      status: "needs_attention",
      payload: {
        ...failedDraft().payload,
        account_number: "ACC-2026-001",
        billing_period: "2025-12",
      },
    });

    const screen = await render(
      <WorkScreen
        result={readyResult({ assignments: [largeAssignment] })}
        queued={[matchingQueued, wrongPeriodQueued]}
      />
    );

    sharedValueSpy.mockClear();
    await fireEvent.press(screen.getByLabelText(/^Assignment /));

    // Virtualization: initial render window shows early stops without mounting the tail.
    expect(screen.getByText(/Customer 1$/)).toBeTruthy();
    expect(screen.queryByText(/Customer 120$/)).toBeNull();
    // Queued badge matches (account_number, billing_period) and ignores mismatched periods.
    expect(screen.getByText(/Waiting to sync/)).toBeTruthy();
    expect(screen.queryByText(/Needs attention/)).toBeNull();
    // No Reanimated shared values allocated per stop row.
    expect(sharedValueSpy).not.toHaveBeenCalled();

    sharedValueSpy.mockRestore();
  });
});

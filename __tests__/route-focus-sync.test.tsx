import React, { createContext, useEffect, useState } from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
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
import { createMemoryQueue } from "@/lib/sync/queue";
import { SubmissionSyncProvider, useSubmissionSync } from "@/lib/sync/SyncProvider";
import type { CachedWorklist, WorklistCache } from "@/lib/worklist/cache";
import Work from "@/app/(tabs)/work";
import History from "@/app/(tabs)/history";
import Sync from "@/app/(tabs)/sync";

// Simulated navigation focus seam: mirrors @react-navigation/native's
// useFocusEffect by re-running the callback whenever its identity changes
// while focused, or whenever focus transitions false -> true.
const mockFocusContext = createContext(true);

jest.mock("expo-router", () => {
  const ReactActual = require("react");
  return {
    useFocusEffect: (callback: () => void | (() => void)) => {
      const focused = ReactActual.useContext(mockFocusContext);
      ReactActual.useEffect(() => {
        if (!focused) return;
        return callback();
      }, [callback, focused]);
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
  refreshToken: string | null = "refresh-1";
  sessionUser: string | null = "reader-1";

  async getRefreshToken() {
    return this.refreshToken;
  }

  async setRefreshToken(token: string) {
    this.refreshToken = token;
  }

  async getSessionUser() {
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

class TrackingWorklistCache implements WorklistCache {
  value: CachedWorklist | null = null;
  saveCount = 0;

  async load() {
    return this.value;
  }

  async save(assignments: WorklistAssignment[], fetchedAt: number) {
    this.saveCount += 1;
    this.value = { assignments, fetchedAt };
  }

  async clear() {
    this.value = null;
  }
}

function createFakeNetInfo(initialConnected = true) {
  let connected = initialConnected;
  const listeners = new Set<(state: NetInfoState) => void>();
  const stateFor = (isConnected: boolean) => ({ isConnected }) as NetInfoState;

  return {
    adapter: {
      fetch: async () => stateFor(connected),
      addEventListener: (listener: (state: NetInfoState) => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    setConnected(next: boolean) {
      connected = next;
      for (const listener of listeners) listener(stateFor(next));
    },
  };
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const makeStop = (overrides: Partial<WorklistStop> = {}): WorklistStop => ({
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

const ASSIGNMENT: WorklistAssignment = {
  assignment_id: 42,
  route_id: 7,
  route_name: "Poblacion North",
  route_code: "R-007",
  billing_period: "2026-01",
  status: "active",
  total_stops: 1,
  completed_stops: 0,
  remaining_stops: 1,
  stops: [makeStop()],
};

const HISTORY_ENTRY: ReadingHistoryEntry = {
  reading_id: 99,
  status: "pending",
  account_number: "ACC-2026-001",
  meter_serial_number: "MTR-2026-001",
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
};

const SUBMISSION: ReadingSubmission = {
  account_number: "ACC-2026-001",
  meter_serial_number: "MTR-2026-001",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "120.500",
  meter_condition: "normal",
  remarks: "",
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
};

const SUBMISSION_RESPONSE: ReadingSubmissionResponse = {
  reading_id: 99,
  status: "pending",
  account_number: "ACC-2026-001",
  meter_serial_number: "MTR-2026-001",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "120.500",
  previous_reading: "110.000",
  consumption: "10.500",
  is_abnormal: false,
  meter_condition: "normal",
  route_stop_id: 101,
  remarks: "",
  tariff: null,
  estimated_amount: "125.00",
  breakdown: [],
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  idempotent_replay: false,
  meter_image: null,
};

function makeHarness(options: { initialConnected?: boolean } = {}) {
  let worklistFetches = 0;
  let historyFetches = 0;
  let assignments: WorklistAssignment[] = [ASSIGNMENT];
  let readings: ReadingHistoryEntry[] = [HISTORY_ENTRY];

  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/token/refresh/")) {
      return jsonResponse(200, { access: "access-1" });
    }
    if (url.endsWith("/plumber/worklist/")) {
      worklistFetches += 1;
      return jsonResponse(200, assignments);
    }
    if (url.endsWith("/plumber/readings/")) {
      historyFetches += 1;
      return jsonResponse(200, readings);
    }
    if (url.endsWith("/plumber/submission/")) {
      return jsonResponse(201, SUBMISSION_RESPONSE);
    }
    return jsonResponse(404, { detail: "Not found" });
  };

  const tokenStore = new FakeTokenStore();
  const client = new ApiClient("https://api.test/api/v1", tokenStore, fetcher);
  const worklistCache = new TrackingWorklistCache();
  const queue = createMemoryQueue();
  const netInfo = createFakeNetInfo(options.initialConnected ?? true);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  function RouteHost({
    focused = true,
    children,
  }: {
    focused?: boolean;
    children: React.ReactNode;
  }) {
    return (
      <QueryClientProvider client={queryClient}>
        <AuthProvider client={client} worklistCache={worklistCache}>
          <SubmissionSyncProvider
            client={client}
            queue={queue}
            worklistCache={worklistCache}
            netInfo={netInfo.adapter}
          >
            <mockFocusContext.Provider value={focused}>{children}</mockFocusContext.Provider>
          </SubmissionSyncProvider>
        </AuthProvider>
      </QueryClientProvider>
    );
  }

  return {
    RouteHost,
    worklistCache,
    netInfo,
    getWorklistFetches: () => worklistFetches,
    getHistoryFetches: () => historyFetches,
    setAssignments: (next: WorklistAssignment[]) => {
      assignments = next;
    },
    setReadings: (next: ReadingHistoryEntry[]) => {
      readings = next;
    },
  };
}

describe("Work and History route focus seam", () => {
  it("loads Work once online without looping or rewriting the cache while focused", async () => {
    const h = makeHarness();
    const screen = await render(
      <h.RouteHost focused>
        <Work />
      </h.RouteHost>
    );

    await waitFor(() => expect(screen.getByText("Poblacion North")).toBeTruthy());
    // Trigger routine re-renders while focused (drilling into an assignment and back).
    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    await fireEvent.press(screen.getByText(/Assignments/));

    // Allow any microtasks/effects to settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(h.getWorklistFetches()).toBe(1);
    expect(h.worklistCache.saveCount).toBe(1);
  });

  it("loads History once and does not refetch on routine interactions", async () => {
    const h = makeHarness();
    const screen = await render(
      <h.RouteHost focused>
        <History />
      </h.RouteHost>
    );

    await waitFor(() => expect(screen.getByText(/ACC-2026-001/)).toBeTruthy());

    await fireEvent.press(screen.getByLabelText("Pending"));
    await fireEvent.press(screen.getByLabelText("All statuses"));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(h.getHistoryFetches()).toBe(1);
  });

  it("refreshes Work and History once when focus returns after navigating away", async () => {
    const h = makeHarness();
    const screen = await render(
      <h.RouteHost focused>
        <Work />
        <History />
      </h.RouteHost>
    );

    await waitFor(() => expect(screen.getByText("Poblacion North")).toBeTruthy());
    await waitFor(() => expect(screen.getByText(/ACC-2026-001/)).toBeTruthy());
    expect(h.getWorklistFetches()).toBe(1);
    expect(h.getHistoryFetches()).toBe(1);

    await screen.rerender(
      <h.RouteHost focused={false}>
        <Work />
        <History />
      </h.RouteHost>
    );
    await screen.rerender(
      <h.RouteHost focused>
        <Work />
        <History />
      </h.RouteHost>
    );

    await waitFor(() => {
      expect(h.getWorklistFetches()).toBe(2);
      expect(h.getHistoryFetches()).toBe(2);
    });
  });

  it("updates Work and Sync Online/Offline indicators immediately from live connectivity", async () => {
    const h = makeHarness({ initialConnected: true });
    const screen = await render(
      <h.RouteHost focused>
        <Work />
        <Sync />
      </h.RouteHost>
    );

    await waitFor(() => expect(screen.getByText("Poblacion North")).toBeTruthy());
    expect(screen.getAllByText("Online")).toHaveLength(2);

    await act(async () => {
      h.netInfo.setConnected(false);
    });

    expect(screen.getAllByText("Offline")).toHaveLength(2);
    expect(screen.queryAllByText("Online")).toHaveLength(0);

    await act(async () => {
      h.netInfo.setConnected(true);
    });

    expect(screen.getAllByText("Online")).toHaveLength(2);
  });

  it("invalidates both Work and History queries directly on a confirmed submission", async () => {
    const h = makeHarness();
    let triggerSave: ((payload: ReadingSubmission) => Promise<unknown>) | null = null;

    function SaveTrigger() {
      const { save } = useSubmissionSync();
      const [ready] = useState(true);
      useEffect(() => {
        if (ready) triggerSave = save;
      }, [ready, save]);
      return null;
    }

    const screen = await render(
      <h.RouteHost focused>
        <Work />
        <History />
        <SaveTrigger />
      </h.RouteHost>
    );

    await waitFor(() => expect(screen.getByText("Poblacion North")).toBeTruthy());
    await waitFor(() => expect(screen.getByText(/ACC-2026-001/)).toBeTruthy());
    expect(h.getWorklistFetches()).toBe(1);
    expect(h.getHistoryFetches()).toBe(1);

    await act(async () => {
      await triggerSave?.(SUBMISSION);
    });

    await waitFor(() => {
      expect(h.getWorklistFetches()).toBe(2);
      expect(h.getHistoryFetches()).toBe(2);
    });
  });
});

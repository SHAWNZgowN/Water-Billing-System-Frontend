import { fireEvent, render } from "@testing-library/react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import Capture, { resolveCaptureTarget } from "@/app/capture";
import Work from "@/app/(tabs)/work";
import type { WorklistAssignment, WorklistStop } from "@/lib/api/types";
import type { QueuedSubmission } from "@/lib/sync/queue";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";
import { useWorklist } from "@/lib/worklist/useWorklist";

jest.mock("expo-router", () => ({
  useLocalSearchParams: jest.fn(),
  useRouter: jest.fn(),
  useFocusEffect: jest.fn(),
}));

jest.mock("expo-crypto", () => ({
  randomUUID: () => require("crypto").randomUUID(),
}));

jest.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
}));

jest.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({ signOut: jest.fn(), offlineNotice: null }),
}));

jest.mock("@/lib/sync/SyncProvider", () => ({
  useSubmissionSync: jest.fn(),
  useRefreshOnRefocus: jest.fn(),
}));

jest.mock("@/lib/worklist/useWorklist", () => ({
  useWorklist: jest.fn(),
}));

const specialStop: WorklistStop = {
  route_stop_id: 102,
  sequence: 2,
  account_number: "ACC-2026-002",
  customer_name: "Maria O'Brien & Sons #5?%",
  address: "Lot 12 / Unit #3 & 4, Brgy. San Jose",
  barangay: "Poblacion",
  account_status: "active",
  meter_serial_number: "MTR-2026-002",
  meter_initial_reading: "40.000",
  meter_is_active: true,
  is_writable: true,
  previous_reading: "145.000",
  reading_state: "not_started",
  reading_id: null,
  current_reading: null,
  consumption: null,
  is_abnormal: false,
  meter_condition: null,
  has_image: false,
  image_url: null,
};

const assignment: WorklistAssignment = {
  assignment_id: 42,
  route_id: 7,
  route_name: "Poblacion North",
  route_code: "R-007",
  billing_period: "2026-01",
  status: "active",
  total_stops: 1,
  completed_stops: 0,
  remaining_stops: 1,
  stops: [specialStop],
};

const longRemarks = `Leak near gate #4 & valve? 100% wet — ${"note ".repeat(120)}end.`;

const needsAttentionRecord: QueuedSubmission = {
  clientSubmissionId: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  payload: {
    account_number: "ACC-2026-002",
    meter_serial_number: "MTR-2026-002",
    billing_period: "2026-01",
    reading_date: "2026-01-15",
    current_reading: "150.500",
    meter_condition: "leaking",
    remarks: longRemarks,
    client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  },
  status: "needs_attention",
  attempts: 1,
  createdAt: 1_000,
  updatedAt: 1_000,
  nextAttemptAt: 1_000,
  lastError: "Rejected.",
  lastErrorStatus: 400,
  serverReadingId: null,
};

describe("ID-only capture routing", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("navigates from Work to /capture with only assignment_id and route_stop_id", async () => {
    const push = jest.fn();
    (useRouter as jest.Mock).mockReturnValue({ push, back: jest.fn() });
    (useSubmissionSync as jest.Mock).mockReturnValue({
      records: [needsAttentionRecord],
      save: jest.fn(),
    });
    (useWorklist as jest.Mock).mockReturnValue({
      status: "ready",
      assignments: [assignment],
      stale: false,
      online: true,
      fetchedAt: 1_000,
      error: null,
      refresh: jest.fn(),
    });

    const screen = await render(<Work />);
    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    await fireEvent.press(screen.getByLabelText(/^Stop 2:/));
    await fireEvent.press(screen.getByLabelText("Fix reading"));

    expect(push).toHaveBeenCalledWith({
      pathname: "/capture",
      params: {
        assignment_id: "42",
        route_stop_id: "102",
      },
    });
  });

  it("resolves a new stop from worklist by IDs without URL PII", async () => {
    (useRouter as jest.Mock).mockReturnValue({ push: jest.fn(), back: jest.fn() });
    (useLocalSearchParams as jest.Mock).mockReturnValue({
      assignment_id: "42",
      route_stop_id: "102",
    });
    (useSubmissionSync as jest.Mock).mockReturnValue({ records: [], save: jest.fn() });
    (useWorklist as jest.Mock).mockReturnValue({
      status: "ready",
      assignments: [assignment],
      stale: false,
      online: true,
      fetchedAt: 1_000,
      error: null,
      refresh: jest.fn(),
    });

    const screen = await render(<Capture />);

    expect(screen.getByText("Record reading")).toBeTruthy();
    expect(screen.getByText(/Maria O'Brien & Sons #5\?%/)).toBeTruthy();
  });

  it("resolves a needs_attention draft with special characters and long remarks from the queue", async () => {
    (useRouter as jest.Mock).mockReturnValue({ push: jest.fn(), back: jest.fn() });
    (useLocalSearchParams as jest.Mock).mockReturnValue({
      assignment_id: "42",
      route_stop_id: "102",
    });
    (useSubmissionSync as jest.Mock).mockReturnValue({
      records: [needsAttentionRecord],
      save: jest.fn(),
    });
    (useWorklist as jest.Mock).mockReturnValue({
      status: "ready",
      assignments: [assignment],
      stale: false,
      online: true,
      fetchedAt: 1_000,
      error: null,
      refresh: jest.fn(),
    });

    const screen = await render(<Capture />);

    expect(screen.getByText("Fix reading")).toBeTruthy();
    expect(screen.getByLabelText("Current reading").props.value).toBe("150.500");
    expect(screen.getByLabelText("Remarks").props.value).toBe(longRemarks);
  });

  it("returns null for missing or invalid IDs and ignores non-needs_attention queue records", () => {
    expect(resolveCaptureTarget([assignment], [], { assignment_id: "abc", route_stop_id: "102" })).toBeNull();
    expect(resolveCaptureTarget([assignment], [], { assignment_id: "42", route_stop_id: "999" })).toBeNull();
    const queuedOnly: QueuedSubmission = { ...needsAttentionRecord, status: "queued" };
    const resolved = resolveCaptureTarget([assignment], [queuedOnly], {
      assignment_id: "42",
      route_stop_id: "102",
    });
    expect(resolved?.stop.route_stop_id).toBe(102);
    expect(resolved?.draft).toBeUndefined();
  });
});

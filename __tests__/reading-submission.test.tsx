import { fireEvent, render, renderHook, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { useCameraPermissions } from "expo-camera";
import { ApiClient, ApiError } from "@/lib/api/client";
import type { TokenStore } from "@/lib/api/tokenStore";
import type {
  ReadingHistoryEntry,
  ReadingSubmission,
  ReadingSubmissionResponse,
  WorklistAssignment,
  WorklistStop,
} from "@/lib/api/types";
import { useReadingHistory } from "@/lib/history/useHistory";
import { HistoryScreen } from "@/app/(tabs)/history";
import {
  createClientSubmissionId,
  observationDate,
  validateReadingInput,
} from "@/lib/readings/submission";
import { durablePhotoStore } from "@/lib/readings/photo";
import { CaptureScreen } from "@/components/readings/CaptureScreen";
import { WorkScreen } from "@/app/(tabs)/work";
import type { WorklistResult } from "@/lib/worklist/useWorklist";
import type { SubmissionOutcome } from "@/lib/sync/coordinator";
import type { QueuedSubmission } from "@/lib/sync/queue";

jest.mock("expo-crypto", () => ({
  randomUUID: () => require("crypto").randomUUID(),
}));

jest.mock("expo-camera", () => {
  const React = require("react");
  return {
    CameraView: React.forwardRef(function CameraView(
      _props: unknown,
      ref: React.Ref<{ takePictureAsync: () => Promise<{ uri: string }> }>
    ) {
      React.useImperativeHandle(ref, () => ({
        takePictureAsync: async () => ({ uri: "file://cache/shot.jpg" }),
      }));
      return null;
    }),
    useCameraPermissions: jest.fn(() => [
      { granted: true, canAskAgain: true },
      jest.fn(async () => ({ granted: true, canAskAgain: true })),
    ]),
  };
});

jest.mock("@/lib/readings/photo", () => ({
  preparePhoto: jest.fn(
    async (_cameraUri: string, destination: string) => destination
  ),
  durablePhotoDestination: jest.fn(() => "file://documents/meter-photos/uuid.jpg"),
  durablePhotoStore: { move: jest.fn(), size: jest.fn(), remove: jest.fn() },
  imageManipulatorCompressor: { compress: jest.fn() },
}));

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

// Fresh client per render so tests share no query cache.
const wrapper = ({ children }: { children: React.ReactNode }) => {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

const makeClient = (fetcher: typeof fetch) =>
  new ApiClient("https://api.test/api/v1", new FakeTokenStore(), fetcher);

const SUBMISSION: ReadingSubmission = {
  account_number: "ACC-2026-002",
  meter_serial_number: "MTR-2026-002",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "150.500",
  meter_condition: "normal",
  remarks: "",
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
};

const SUBMISSION_RESPONSE: ReadingSubmissionResponse = {
  reading_id: 42,
  status: "pending",
  account_number: "ACC-2026-002",
  meter_serial_number: "MTR-2026-002",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "150.500",
  previous_reading: "145.000",
  consumption: "5.500",
  is_abnormal: false,
  meter_condition: "normal",
  route_stop_id: 102,
  remarks: "",
  tariff: null,
  estimated_amount: "125.00",
  breakdown: [],
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  idempotent_replay: false,
  meter_image: null,
};

const stop = (overrides: Partial<WorklistStop> = {}): WorklistStop => ({
  route_stop_id: 102,
  sequence: 2,
  account_number: "ACC-2026-002",
  customer_name: "Jose Cruz",
  address: "48 Mabini Street",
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
  ...overrides,
});

const assignment: WorklistAssignment = {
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
      account_number: "ACC-2026-001",
      customer_name: "Maria Santos",
      is_writable: false,
      reading_state: "pending",
      current_reading: "120.500",
      meter_condition: "normal",
    }),
    stop(),
  ],
};

const readyResult = (): WorklistResult => ({
  status: "ready",
  assignments: [assignment],
  stale: false,
  online: true,
  fetchedAt: 1700000000000,
  error: null,
  refresh: () => {},
});

const queuedRecord = (overrides: Partial<QueuedSubmission> = {}): QueuedSubmission => ({
  clientSubmissionId: SUBMISSION.client_submission_id,
  payload: SUBMISSION,
  status: "queued",
  attempts: 1,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  nextAttemptAt: 1700000001000,
  lastError: "Network request failed",
  lastErrorStatus: null,
  serverReadingId: null,
  ...overrides,
});

const outcome = ({
  record = queuedRecord(),
  ...overrides
}: Partial<SubmissionOutcome> & { status: SubmissionOutcome["status"] }): SubmissionOutcome => ({
  record,
  ...overrides,
});

describe("reading validation", () => {
  it("requires a value and accepts up to three decimal places", () => {
    expect(validateReadingInput("")).toEqual({
      ok: false,
      message: "Enter the current meter reading.",
    });
    expect(validateReadingInput("125")).toEqual({ ok: true, value: "125" });
    expect(validateReadingInput("125.5")).toEqual({ ok: true, value: "125.5" });
    expect(validateReadingInput("125.500")).toEqual({ ok: true, value: "125.500" });
    expect(validateReadingInput(".5")).toEqual({ ok: true, value: "0.5" });
  });

  it("rejects negatives, non-numeric text, and more than three decimals", () => {
    expect(validateReadingInput("-1").ok).toBe(false);
    expect(validateReadingInput("12a").ok).toBe(false);
    expect(validateReadingInput("1,000").ok).toBe(false);
    expect(validateReadingInput("125.5001").ok).toBe(false);
  });

  it("generates a UUID-shaped client submission id", () => {
    expect(createClientSubmissionId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });
});

describe("ApiClient submission through the seam", () => {
  it("posts JSON to the submission endpoint and returns the server result", async () => {
    let request: RequestInit | undefined;
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/token/")) {
        return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
      }
      request = init;
      return jsonResponse(201, SUBMISSION_RESPONSE);
    };
    const client = makeClient(fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    await expect(client.submitReading(SUBMISSION)).resolves.toEqual(SUBMISSION_RESPONSE);
    expect(request?.method).toBe("POST");
    expect(JSON.parse(String(request?.body))).toEqual(SUBMISSION);
  });

  it("surfaces 400 field feedback as a non-retryable ApiError", async () => {
    const fetcher: typeof fetch = async (input) =>
      String(input).endsWith("/token/")
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(400, {
            billing_period: ["Reading for account 'ACC-2026-002' and period '2026-01' already exists."],
          });
    const client = makeClient(fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    const error = await client.submitReading(SUBMISSION).catch((cause) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.fields.billing_period[0]).toMatch(/already exists/);
  });

  it("keeps a 403 permission failure distinct", async () => {
    const fetcher: typeof fetch = async (input) =>
      String(input).endsWith("/token/")
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(403, { detail: "You do not have permission to perform this action." });
    const client = makeClient(fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    const error = await client.submitReading(SUBMISSION).catch((cause) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(403);
    expect(error.message).toMatch(/permission/i);
  });
});

describe("Capture screen", () => {
  it("saves a reading with the assignment period and current observation date", async () => {
    const save = jest.fn(async () =>
      outcome({ status: "submitted", response: SUBMISSION_RESPONSE })
    );
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5");
    await fireEvent.press(screen.getByLabelText("Leaking"));
    await fireEvent.changeText(screen.getByLabelText("Remarks"), "Meter box is wet");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() => expect(screen.getByText(/Reading submitted/)).toBeTruthy());
    expect(screen.getByText(/Review status: Pending/)).toBeTruthy();
    expect(screen.getByText(/Estimated amount: 125.00 \(preview, not a bill\)/)).toBeTruthy();
    expect(save).toHaveBeenCalledWith({
      account_number: "ACC-2026-002",
      meter_serial_number: "MTR-2026-002",
      billing_period: "2026-01",
      reading_date: observationDate(),
      current_reading: "150.5",
      meter_condition: "leaking",
      remarks: "Meter box is wet",
      client_submission_id: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("shows a durable queued state when the upload cannot reach the server", async () => {
    const save = jest.fn(async () => outcome({ status: "queued" }));
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() => expect(screen.getByText(/Saved for sync/)).toBeTruthy());
    expect(screen.getByText(/saved on this device/)).toBeTruthy();
    expect(screen.getByText(/Waiting to sync/)).toBeTruthy();
    expect(
      screen.getByText(new RegExp(`Submission ID ${SUBMISSION.client_submission_id}`))
    ).toBeTruthy();
  });

  it("shows a durable conflict with no automatic retry", async () => {
    const save = jest.fn(async () => outcome({ status: "conflict" }));
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() => expect(screen.getByText(/Reading conflict/)).toBeTruthy());
    expect(screen.getByText(/will not be retried automatically/)).toBeTruthy();
    expect(screen.queryByLabelText("Save reading")).toBeNull();
  });

  it("blocks submission client-side when the reading is invalid", async () => {
    const save = jest.fn(async () => outcome({ status: "submitted", response: SUBMISSION_RESPONSE }));
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5001");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    expect(screen.getByText(/up to 3 decimal places/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("shows 400 field feedback without a local retry", async () => {
    const save = jest.fn(async () =>
      outcome({
        status: "needs_attention",
        error: {
          message: "Reading already exists.",
          status: 400,
          fields: {
            billing_period: [
              "Reading for account 'ACC-2026-002' and period '2026-01' already exists.",
            ],
          },
        },
      })
    );
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() => expect(screen.getByText(/already exists/)).toBeTruthy());
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("reopens a rejected draft pre-filled and resaves under the same submission id", async () => {
    const save = jest.fn(async (_payload: ReadingSubmission) =>
      outcome({ status: "submitted", response: SUBMISSION_RESPONSE })
    );
    const draft: ReadingSubmission = {
      ...SUBMISSION,
      meter_condition: "leaking",
      remarks: "Meter box is wet",
      image_uri: "file://documents/meter-photos/uuid.jpg",
    };
    const screen = await render(
      <CaptureScreen
        stop={stop()}
        billingPeriod="2026-01"
        draft={draft}
        sync={{ save }}
      />
    );

    expect(screen.getByText("Fix reading")).toBeTruthy();
    expect(screen.getByLabelText("Current reading").props.value).toBe("150.500");
    expect(screen.getByLabelText("Remarks").props.value).toBe("Meter box is wet");
    expect(screen.getByLabelText("Leaking").props.accessibilityState.checked).toBe(true);
    expect(screen.getByLabelText("Meter photo preview")).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText("Current reading"), "151.000");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledWith({
      ...draft,
      current_reading: "151.000",
    });
  });

  it("shows a distinct permission message on 403", async () => {
    const save = jest.fn(async () =>
      outcome({
        status: "needs_attention",
        error: { message: "Forbidden.", status: 403, fields: {} },
      })
    );
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() =>
      expect(screen.getByText(/don't have permission to submit readings/)).toBeTruthy()
    );
  });

  it("disables submission for a non-writable stop and explains why", async () => {
    const screen = await render(
      <CaptureScreen
        stop={stop({ is_writable: false, reading_state: "pending" })}
        billingPeriod="2026-01"
        sync={{ save: jest.fn() }}
      />
    );

    expect(screen.getByText(/This stop is not writable\./)).toBeTruthy();
    expect(screen.getByText(/already exists for this period/)).toBeTruthy();
    expect(screen.queryByLabelText("Save reading")).toBeNull();
  });

  it("attaches a captured photo to the draft and submits it with the reading", async () => {
    const save = jest.fn(async (_payload: ReadingSubmission) =>
      outcome({ status: "submitted", response: SUBMISSION_RESPONSE })
    );
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.press(screen.getByLabelText("Add photo"));
    await fireEvent.press(screen.getByLabelText("Take photo"));

    await waitFor(() => expect(screen.getByLabelText("Meter photo preview")).toBeTruthy());
    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].image_uri).toBe("file://documents/meter-photos/uuid.jpg");
  });

  it("lets the reader remove the photo so it is not submitted", async () => {
    const save = jest.fn(async (_payload: ReadingSubmission) =>
      outcome({ status: "submitted", response: SUBMISSION_RESPONSE })
    );
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save }} />
    );

    await fireEvent.press(screen.getByLabelText("Add photo"));
    await fireEvent.press(screen.getByLabelText("Take photo"));
    await waitFor(() => expect(screen.getByLabelText("Remove photo")).toBeTruthy());

    await fireEvent.press(screen.getByLabelText("Remove photo"));
    await fireEvent.changeText(screen.getByLabelText("Current reading"), "150.5");
    await fireEvent.press(screen.getByLabelText("Save reading"));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].image_uri).toBeUndefined();
    expect(durablePhotoStore.remove).toHaveBeenCalledWith(
      "file://documents/meter-photos/uuid.jpg"
    );
  });

  it("requests camera permission on fresh install (granted: false) and opens camera when granted", async () => {
    const requestPermission = jest.fn(async () => ({ granted: true, canAskAgain: true }));
    (useCameraPermissions as jest.Mock).mockReturnValueOnce([
      { granted: false, canAskAgain: true },
      requestPermission,
    ]);
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save: jest.fn() }} />
    );

    await fireEvent.press(screen.getByLabelText("Add photo"));

    await waitFor(() => expect(screen.getByLabelText("Take photo")).toBeTruthy());
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });

  it("shows clear permission guidance when camera permission is denied", async () => {
    const requestPermission = jest.fn(async () => ({ granted: false, canAskAgain: true }));
    (useCameraPermissions as jest.Mock).mockReturnValueOnce([
      { granted: false, canAskAgain: true },
      requestPermission,
    ]);
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save: jest.fn() }} />
    );

    await fireEvent.press(screen.getByLabelText("Add photo"));

    await waitFor(() =>
      expect(screen.getByText(/Camera access is needed to attach a meter photo\./)).toBeTruthy()
    );
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Take photo")).toBeNull();
  });

  it("guides the reader to device settings when camera permission cannot be asked again", async () => {
    const requestPermission = jest.fn(async () => ({ granted: false, canAskAgain: false }));
    (useCameraPermissions as jest.Mock).mockReturnValueOnce([
      { granted: false, canAskAgain: false },
      requestPermission,
    ]);
    const screen = await render(
      <CaptureScreen stop={stop()} billingPeriod="2026-01" sync={{ save: jest.fn() }} />
    );

    await fireEvent.press(screen.getByLabelText("Add photo"));

    await waitFor(() => expect(screen.getByText(/device settings/i)).toBeTruthy());
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Take photo")).toBeNull();
  });
});

describe("Reading history", () => {
  const entry = (overrides: Partial<ReadingHistoryEntry> = {}): ReadingHistoryEntry => ({
    reading_id: 42,
    status: "pending",
    account_number: "ACC-2026-002",
    meter_serial_number: "MTR-2026-002",
    billing_period: "2026-01",
    reading_date: "2026-01-15",
    current_reading: "150.500",
    previous_reading: "145.000",
    consumption: "5.500",
    is_abnormal: false,
    meter_condition: "normal",
    route_stop_id: 102,
    remarks: "",
    rejection_reason: "",
    client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
    is_billable: false,
    has_image: false,
    image_url: null,
    ...overrides,
  });

  it("loads the submitted reading from the server boundary", async () => {
    const fetcher: typeof fetch = async (input) =>
      String(input).endsWith("/token/")
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(200, [entry()]);
    const client = makeClient(fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    const hook = await renderHook(() => useReadingHistory(client), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.readings).toEqual([entry()]);
  });

  it("surfaces an empty server response as the no-readings state", async () => {
    const fetcher: typeof fetch = async (input) =>
      String(input).endsWith("/token/")
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(200, []);
    const client = makeClient(fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    const hook = await renderHook(() => useReadingHistory(client), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.readings).toEqual([]);
    const screen = await render(<HistoryScreen result={hook.result.current} />);
    expect(screen.getByText("No readings yet.")).toBeTruthy();
  });

  it("renders a submitted reading in history", async () => {
    const screen = await render(
      <HistoryScreen result={{ status: "ready", readings: [entry()], error: null, refresh: () => {} }} />
    );

    expect(screen.getByText(/ACC-2026-002/)).toBeTruthy();
    expect(screen.getByText(/MTR-2026-002/)).toBeTruthy();
    expect(screen.getByText(/Period 2026-01/)).toBeTruthy();
    expect(screen.getByText(/Reading date 2026-01-15/)).toBeTruthy();
    expect(screen.getAllByText(/Pending/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Consumption 5\.500/)).toBeTruthy();
  });

  it("shows every contract field in the detail screen", async () => {
    const screen = await render(
      <HistoryScreen
        result={{
          status: "ready",
          readings: [
            entry({
              is_abnormal: true,
              is_billable: true,
              meter_condition: "leaking",
              remarks: "Meter box flooded",
              has_image: true,
            }),
          ],
          error: null,
          refresh: () => {},
        }}
      />
    );

    await fireEvent.press(screen.getByLabelText("Reading ACC-2026-002 2026-01 2026-01-15"));

    expect(screen.getByText("Review status: Pending")).toBeTruthy();
    expect(screen.getByText("Consumption: 5.500")).toBeTruthy();
    expect(screen.getByText("Meter condition: Leaking")).toBeTruthy();
    expect(screen.getByText("The server flagged this consumption as abnormal.")).toBeTruthy();
    expect(screen.getByText("Billable: Yes")).toBeTruthy();
    expect(screen.getByText("Remarks: Meter box flooded")).toBeTruthy();
    expect(screen.getByText("Meter photo attached")).toBeTruthy();
    expect(screen.getByText("Submission ID c8a74e50-2d7c-48c9-bb2e-33671a5ff634")).toBeTruthy();
    expect(screen.getByText("Reading ID 42")).toBeTruthy();
  });

  it("shows the supervisor reason on a rejected reading with no resubmission controls", async () => {
    const screen = await render(
      <HistoryScreen
        result={{
          status: "ready",
          readings: [
            entry({
              status: "rejected",
              rejection_reason: "Photo does not match the meter serial.",
            }),
          ],
          error: null,
          refresh: () => {},
        }}
      />
    );

    await fireEvent.press(screen.getByLabelText("Reading ACC-2026-002 2026-01 2026-01-15"));

    expect(screen.getByText("Review status: Rejected")).toBeTruthy();
    expect(screen.getByText("Photo does not match the meter serial.")).toBeTruthy();
    expect(screen.queryByLabelText("Record reading")).toBeNull();
    expect(screen.queryByText(/Resubmit/)).toBeNull();
    expect(screen.queryByText(/Correct reading/)).toBeNull();
  });

  it("states when a reading has no image on the server", async () => {
    const screen = await render(
      <HistoryScreen
        result={{
          status: "ready",
          readings: [entry({ has_image: false, image_url: null })],
          error: null,
          refresh: () => {},
        }}
      />
    );

    await fireEvent.press(screen.getByLabelText("Reading ACC-2026-002 2026-01 2026-01-15"));

    expect(screen.getByText("No meter photo")).toBeTruthy();
  });

  it("filters by review status and shows a clearable empty-filter state", async () => {
    const screen = await render(
      <HistoryScreen result={{ status: "ready", readings: [entry()], error: null, refresh: () => {} }} />
    );

    await fireEvent.press(screen.getByLabelText("Rejected"));

    expect(screen.getByText("No readings match these filters.")).toBeTruthy();
    expect(screen.queryByText(/ACC-2026-002/)).toBeNull();

    await fireEvent.press(screen.getByLabelText("Clear filters"));

    expect(screen.getByText(/ACC-2026-002/)).toBeTruthy();
    expect(screen.queryByText("No readings match these filters.")).toBeNull();
  });

  it("filters by billing period", async () => {
    const screen = await render(
      <HistoryScreen
        result={{
          status: "ready",
          readings: [entry(), entry({ reading_id: 43, billing_period: "2026-02", reading_date: "2026-02-10" })],
          error: null,
          refresh: () => {},
        }}
      />
    );

    await fireEvent.press(screen.getByLabelText("2026-02"));

    expect(screen.getByText(/Period 2026-02/)).toBeTruthy();
    expect(screen.queryByText(/Period 2026-01 ·/)).toBeNull();
    expect(screen.getByText("Showing 1 of 2 readings.")).toBeTruthy();
  });

  it("virtualizes large reading histories and filters them through FlatList", async () => {
    const readings = Array.from({ length: 120 }, (_, i) =>
      entry({
        reading_id: 1000 + i,
        account_number: `ACC-2026-${String(i + 1).padStart(3, "0")}`,
        billing_period: i === 119 ? "2026-02" : "2026-01",
        status: i === 119 ? "approved" : "pending",
      })
    );
    const screen = await render(
      <HistoryScreen result={{ status: "ready", readings, error: null, refresh: () => {} }} />
    );

    // Virtualization: initial window mounts early readings without mounting the tail.
    expect(screen.getByText(/ACC-2026-001/)).toBeTruthy();
    expect(screen.queryByText(/ACC-2026-120/)).toBeNull();

    await fireEvent.press(screen.getByLabelText("2026-02"));
    expect(screen.getByText(/ACC-2026-120/)).toBeTruthy();
    expect(screen.getByText("Showing 1 of 120 readings.")).toBeTruthy();
  });
});

import { fireEvent, render, renderHook, waitFor } from "@testing-library/react-native";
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

jest.mock("expo-camera", () => {
  const React = require("react");
  return {
    CameraView: React.forwardRef(
      (_props: unknown, ref: React.Ref<{ takePictureAsync: () => Promise<{ uri: string }> }>) => {
        React.useImperativeHandle(ref, () => ({
          takePictureAsync: async () => ({ uri: "file://cache/shot.jpg" }),
        }));
        return null;
      }
    ),
    useCameraPermissions: () => [{ granted: true }, jest.fn(async () => ({ granted: true }))],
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
});

describe("Reading history", () => {
  const entry: ReadingHistoryEntry = {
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
  };

  it("loads the submitted reading from the server boundary", async () => {
    const fetcher: typeof fetch = async (input) =>
      String(input).endsWith("/token/")
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(200, [entry]);
    const client = makeClient(fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    const hook = await renderHook(() => useReadingHistory(client));

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.readings).toEqual([entry]);
  });

  it("renders a submitted reading in history", async () => {
    const screen = await render(
      <HistoryScreen
        result={{ status: "ready", readings: [entry], error: null, refresh: () => {} }}
      />
    );

    expect(screen.getByText(/ACC-2026-002/)).toBeTruthy();
    expect(screen.getByText(/MTR-2026-002/)).toBeTruthy();
    expect(screen.getByText(/Period 2026-01/)).toBeTruthy();
    expect(screen.getByText(/Reading date 2026-01-15/)).toBeTruthy();
    expect(screen.getByText(/Pending/)).toBeTruthy();
    expect(screen.getByText(/Consumption 5\.500/)).toBeTruthy();
  });
});

describe("Work screen capture entry", () => {
  it("opens a writable stop in capture", async () => {
    const onOpenCapture = jest.fn();
    const screen = await render(
      <WorkScreen result={readyResult()} onOpenCapture={onOpenCapture} />
    );

    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    await fireEvent.press(screen.getByLabelText(/^Stop 2:/));
    await fireEvent.press(screen.getByLabelText("Record reading"));

    expect(onOpenCapture).toHaveBeenCalledWith(assignment, assignment.stops[1]);
  });

  it("shows a queued reading on its stop and blocks a second capture", async () => {
    const screen = await render(
      <WorkScreen result={readyResult()} queued={[queuedRecord()]} />
    );

    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    expect(screen.getByText(/Saved on this device/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Stop 2:/));

    expect(screen.getByText(/Waiting to sync/)).toBeTruthy();
    expect(screen.getByText(/Attempts: 1/)).toBeTruthy();
    expect(screen.getByText(/Last error: Network request failed/)).toBeTruthy();
    expect(screen.queryByLabelText("Record reading")).toBeNull();
  });

  it("shows why a completed stop is locked and offers no capture action", async () => {
    const screen = await render(<WorkScreen result={readyResult()} />);

    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    await fireEvent.press(screen.getByLabelText(/^Stop 1:/));

    expect(screen.getByText(/Not writable for this period\./)).toBeTruthy();
    expect(screen.getByText(/already exists for this period/)).toBeTruthy();
    expect(screen.queryByLabelText("Record reading")).toBeNull();
  });
});

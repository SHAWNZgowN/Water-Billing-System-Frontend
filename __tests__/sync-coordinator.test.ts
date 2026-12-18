import { ApiError } from "@/lib/api/client";
import type {
  ReadingSubmission,
  ReadingSubmissionResponse,
} from "@/lib/api/types";
import {
  MAX_BACKOFF_MS,
  SubmissionCoordinator,
  backoffDelay,
  classifyFailure,
} from "@/lib/sync/coordinator";
import {
  createMemoryQueue,
  queuedForStop,
  type QueuedSubmission,
  type SubmissionQueue,
} from "@/lib/sync/queue";

const submission = (overrides: Partial<ReadingSubmission> = {}): ReadingSubmission => ({
  account_number: "ACC-2026-002",
  meter_serial_number: "MTR-2026-002",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "150.500",
  meter_condition: "normal",
  remarks: "",
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  ...overrides,
});

const serverResponse = (
  overrides: Partial<ReadingSubmissionResponse> = {}
): ReadingSubmissionResponse => ({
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
  ...overrides,
});

const queuedRecord = (overrides: Partial<QueuedSubmission> = {}): QueuedSubmission => ({
  clientSubmissionId: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  payload: submission(),
  status: "queued",
  attempts: 0,
  createdAt: 1_000,
  updatedAt: 1_000,
  nextAttemptAt: 1_000,
  lastError: null,
  lastErrorStatus: null,
  serverReadingId: null,
  ...overrides,
});

/**
 * Coordinator wired to the in-memory queue and a controllable clock.
 * Timers are recorded instead of fired, so retry decisions stay deterministic.
 */
function harness(
  options: {
    queue?: SubmissionQueue;
    fail?: unknown;
    resolve?: ReadingSubmissionResponse;
    onSubmitted?: (response: ReadingSubmissionResponse, record: QueuedSubmission) => void;
  } = {}
) {
  const queue = options.queue ?? createMemoryQueue();
  const clock = { now: 1_000 };
  const timers: { callback: () => void; delayMs: number }[] = [];
  const submit = jest.fn(async () => {
    if (options.fail !== undefined) throw options.fail;
    return options.resolve ?? serverResponse();
  });
  const coordinator = new SubmissionCoordinator({
    queue,
    submit,
    now: () => clock.now,
    schedule: (callback, delayMs) => {
      timers.push({ callback, delayMs });
      return timers.length;
    },
    cancelSchedule: () => {},
    onSubmitted: options.onSubmitted,
  });
  return {
    queue,
    clock,
    timers,
    submit,
    coordinator,
    advance(ms: number) {
      clock.now += ms;
    },
  };
}

describe("backoff and failure classification", () => {
  it("backs off exponentially and caps the delay", () => {
    expect([1, 2, 3, 4, 7].map(backoffDelay)).toEqual([1_000, 2_000, 4_000, 8_000, 60_000]);
    expect(backoffDelay(100)).toBe(MAX_BACKOFF_MS);
  });

  it("classifies each HTTP outcome", () => {
    expect(classifyFailure(new ApiError("conflict", 409))).toBe("conflict");
    expect(classifyFailure(new ApiError("auth", 401))).toBe("authentication");
    expect(classifyFailure(new ApiError("invalid", 400))).toBe("needs_attention");
    expect(classifyFailure(new ApiError("forbidden", 403))).toBe("needs_attention");
    expect(classifyFailure(new ApiError("throttled", 429))).toBe("retryable");
    expect(classifyFailure(new ApiError("server", 503))).toBe("retryable");
    expect(classifyFailure(new TypeError("Network request failed"))).toBe("retryable");
  });
});

describe("submission coordinator", () => {
  it("saves the full payload before uploading and clears it after 201", async () => {
    const queue = createMemoryQueue();
    let storedBeforeUpload = 0;
    const submit = jest.fn(async () => {
      storedBeforeUpload = (await queue.list()).length;
      return serverResponse();
    });
    const onSubmitted = jest.fn();
    const coordinator = new SubmissionCoordinator({
      queue,
      submit,
      now: () => 1_000,
      schedule: () => 1,
      cancelSchedule: () => {},
      onSubmitted,
    });

    const outcome = await coordinator.save(submission());

    expect(storedBeforeUpload).toBe(1);
    expect(submit).toHaveBeenCalledWith(submission());
    expect(outcome.status).toBe("submitted");
    expect(outcome.response?.reading_id).toBe(42);
    expect(onSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ reading_id: 42 }),
      expect.objectContaining({ serverReadingId: 42 })
    );
    await expect(queue.list()).resolves.toEqual([]);
  });

  it("treats an identical 200 replay as success with no duplicate", async () => {
    const h = harness({
      resolve: serverResponse({ idempotent_replay: true }),
    });

    const outcome = await h.coordinator.save(submission());

    expect(outcome.status).toBe("submitted");
    expect(h.submit).toHaveBeenCalledTimes(1);
    await expect(h.queue.list()).resolves.toEqual([]);
  });

  it("keeps a network failure queued with attempts, time and last error", async () => {
    const h = harness({ fail: new TypeError("Network request failed") });

    const outcome = await h.coordinator.save(submission());

    expect(outcome.status).toBe("queued");
    const [record] = await h.queue.list();
    expect(record.clientSubmissionId).toBe(submission().client_submission_id);
    expect(record.payload).toEqual(submission());
    expect(record.status).toBe("queued");
    expect(record.attempts).toBe(1);
    expect(record.lastError).toBe("Network request failed");
    expect(record.nextAttemptAt).toBe(2_000);
  });

  it("does not retry before backoff expires, then retries when due", async () => {
    const h = harness({ fail: new TypeError("Network request failed") });
    await h.coordinator.save(submission());
    expect(h.submit).toHaveBeenCalledTimes(1);

    h.advance(999);
    await h.coordinator.sync();
    expect(h.submit).toHaveBeenCalledTimes(1);

    h.advance(1);
    await h.coordinator.sync();
    expect(h.submit).toHaveBeenCalledTimes(2);
    const [record] = await h.queue.list();
    expect(record.attempts).toBe(2);
    expect(record.nextAttemptAt).toBe(4_000);
  });

  it("force sync ignores backoff for launch, resume and connectivity regain", async () => {
    const h = harness({ fail: new TypeError("Network request failed") });
    await h.coordinator.save(submission());

    await h.coordinator.sync({ force: true });

    expect(h.submit).toHaveBeenCalledTimes(2);
  });

  it("keeps 429 and temporary 5xx retryable", async () => {
    const throttled = harness({ fail: new ApiError("Too many requests.", 429) });
    expect((await throttled.coordinator.save(submission())).status).toBe("queued");
    expect((await throttled.queue.list())[0]).toMatchObject({
      status: "queued",
      attempts: 1,
      nextAttemptAt: 2_000,
    });

    const serverError = harness({ fail: new ApiError("Bad gateway.", 502) });
    expect((await serverError.coordinator.save(submission())).status).toBe("queued");
    expect((await serverError.queue.list())[0].status).toBe("queued");
  });

  it("keeps a 409 conflict durable without changing the UUID or payload", async () => {
    const h = harness({ fail: new ApiError("Idempotency conflict.", 409) });

    const outcome = await h.coordinator.save(submission());

    expect(outcome.status).toBe("conflict");
    const [record] = await h.queue.list();
    expect(record.status).toBe("conflict");
    expect(record.clientSubmissionId).toBe(submission().client_submission_id);
    expect(record.payload).toEqual(submission());

    await h.coordinator.sync({ force: true });
    expect(h.submit).toHaveBeenCalledTimes(1);
    await h.coordinator.save(submission({ current_reading: "999" }));
    expect(h.submit).toHaveBeenCalledTimes(1);
    const [still] = await h.queue.list();
    expect(still.payload).toEqual(submission());
    expect(still.status).toBe("conflict");
  });

  it("moves 400 and 403 to needs-attention and never auto-retries them", async () => {
    for (const status of [400, 403]) {
      const h = harness({ fail: new ApiError("Rejected.", status) });
      const outcome = await h.coordinator.save(submission());
      expect(outcome.status).toBe("needs_attention");
      const [record] = await h.queue.list();
      expect(record.status).toBe("needs_attention");

      await h.coordinator.sync({ force: true });
      expect(h.submit).toHaveBeenCalledTimes(1);
    }
  });

  it("replaces a needs-attention draft on resave and resubmits with the same id", async () => {
    const submit = jest
      .fn()
      .mockRejectedValueOnce(new ApiError("Reading already exists.", 400))
      .mockResolvedValueOnce(serverResponse({ current_reading: "151.000" }));
    const queue = createMemoryQueue();
    const coordinator = new SubmissionCoordinator({
      queue,
      submit,
      now: () => 1_000,
      schedule: () => 1,
      cancelSchedule: () => {},
    });

    const rejected = await coordinator.save(submission());
    expect(rejected.status).toBe("needs_attention");

    const corrected = submission({ current_reading: "151.000" });
    const resaved = await coordinator.save(corrected);

    expect(resaved.status).toBe("submitted");
    expect(submit).toHaveBeenLastCalledWith(corrected);
    await expect(queue.list()).resolves.toEqual([]);
  });

  it("leaves records queued on 401 and stops the batch for the auth path", async () => {
    const first = queuedRecord({ createdAt: 1_000 });
    const second = queuedRecord({
      clientSubmissionId: "d9b85f61-3e8d-49da-ac3f-44782b6a0075",
      payload: submission({
        account_number: "ACC-2026-003",
        client_submission_id: "d9b85f61-3e8d-49da-ac3f-44782b6a0075",
      }),
      createdAt: 2_000,
    });
    const h = harness({
      queue: createMemoryQueue([first, second]),
      fail: new ApiError("Authentication credentials were not provided.", 401),
    });

    await h.coordinator.sync({ force: true });

    expect(h.submit).toHaveBeenCalledTimes(1);
    const records = await h.queue.list();
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ status: "queued", attempts: 1 });
    expect(records[1]).toMatchObject({ status: "queued", attempts: 0 });
  });

  it("recovers a persisted queue after restart in capture order", async () => {
    const older = queuedRecord({ createdAt: 1_000 });
    const newer = queuedRecord({
      clientSubmissionId: "d9b85f61-3e8d-49da-ac3f-44782b6a0075",
      payload: submission({
        account_number: "ACC-2026-003",
        client_submission_id: "d9b85f61-3e8d-49da-ac3f-44782b6a0075",
      }),
      createdAt: 2_000,
    });
    const order: string[] = [];
    const coordinator = new SubmissionCoordinator({
      queue: createMemoryQueue([newer, older]),
      submit: async (payload) => {
        order.push(payload.account_number);
        return serverResponse({ reading_id: order.length });
      },
      now: () => 3_000,
      schedule: () => 1,
      cancelSchedule: () => {},
    });

    await coordinator.sync({ force: true });

    expect(order).toEqual(["ACC-2026-002", "ACC-2026-003"]);
    await expect(coordinator.list()).resolves.toEqual([]);
  });

  it("finds the queued record for a stop by account and period", () => {
    const record = queuedRecord();
    expect(queuedForStop([record], "ACC-2026-002", "2026-01")).toBe(record);
    expect(queuedForStop([record], "ACC-2026-002", "2026-02")).toBeNull();
  });

  it("persists save() immediately while a background sync() upload is stalled, then drains it", async () => {
    const first = queuedRecord({ createdAt: 1_000 });
    const secondPayload = submission({
      account_number: "ACC-2026-003",
      client_submission_id: "d9b85f61-3e8d-49da-ac3f-44782b6a0075",
    });
    let markFirstStarted!: () => void;
    const firstUploadStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    let finishFirst!: (response: ReadingSubmissionResponse) => void;
    const uploaded: string[] = [];
    const queue = createMemoryQueue([first]);
    const coordinator = new SubmissionCoordinator({
      queue,
      submit: (payload) => {
        uploaded.push(payload.account_number);
        if (payload.client_submission_id === first.clientSubmissionId) {
          markFirstStarted();
          return new Promise<ReadingSubmissionResponse>((resolve) => {
            finishFirst = resolve;
          });
        }
        return Promise.resolve(serverResponse({ reading_id: 43, account_number: payload.account_number }));
      },
      now: () => 2_000,
      schedule: () => 1,
      cancelSchedule: () => {},
    });

    const syncing = coordinator.sync({ force: true });
    await firstUploadStarted;

    // save() must persist and return promptly without waiting on the stalled sync().
    const outcome = await coordinator.save(secondPayload);
    expect(outcome.status).toBe("queued");
    const persisted = await queue.list();
    expect(persisted.map((r) => r.clientSubmissionId)).toContain(secondPayload.client_submission_id);

    // Unblock the stalled upload; the newly queued submission drains automatically.
    finishFirst(serverResponse({ reading_id: 42 }));
    await syncing;
    expect(uploaded).toEqual(["ACC-2026-002", "ACC-2026-003"]);
    await expect(queue.list()).resolves.toEqual([]);
  });

  it("resolves save() promptly as queued without uploading when known offline", async () => {
    const queue = createMemoryQueue();
    const submit = jest.fn(async () => serverResponse());
    const coordinator = new SubmissionCoordinator({
      queue,
      submit,
      isOnline: () => false,
      now: () => 1_000,
      schedule: () => 1,
      cancelSchedule: () => {},
    });

    const outcome = await coordinator.save(submission());

    expect(outcome.status).toBe("queued");
    expect(submit).not.toHaveBeenCalled();
    const [record] = await queue.list();
    expect(record).toMatchObject({
      clientSubmissionId: submission().client_submission_id,
      status: "queued",
      attempts: 0,
    });
  });
});

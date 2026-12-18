import { ApiError, SessionExpiredError } from "@/lib/api/client";
import type { ReadingSubmission, ReadingSubmissionResponse } from "@/lib/api/types";
import { isRetryableStatus, type QueuedSubmission, type SubmissionQueue } from "@/lib/sync/queue";

/** Cap on retry delay so an outage never hammers the server or drains the battery. */
export const MAX_BACKOFF_MS = 60_000;

/** Bounded exponential backoff: 1s, 2s, 4s ... capped at MAX_BACKOFF_MS. */
export function backoffDelay(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.max(0, attempts - 1));
}

export type FailureKind = "retryable" | "authentication" | "conflict" | "needs_attention";

/**
 * HTTP success is authoritative, so only a non-2xx response lands here.
 * 409 is a durable conflict; 400/403 need the reader; 401 belongs to the
 * authentication/refresh path; 429, 5xx and unreachable networks retry.
 */
export function classifyFailure(error: unknown): FailureKind {
  if (!(error instanceof ApiError)) return "retryable";
  if (error.status === 409) return "conflict";
  if (error.status === 401) return "authentication";
  if (error.status === 400 || error.status === 403) return "needs_attention";
  if (error.status === 429 || error.status >= 500) return "retryable";
  return "needs_attention";
}

export type SubmissionOutcome = {
  status: "submitted" | "queued" | "conflict" | "needs_attention";
  record: QueuedSubmission;
  response?: ReadingSubmissionResponse;
  error?: {
    message: string;
    status: number | null;
    fields: Record<string, string[]>;
  };
  failure?: FailureKind;
};

type Schedule = (callback: () => void, delayMs: number) => unknown;
type CancelSchedule = (handle: unknown) => void;

export type CoordinatorDeps = {
  queue: SubmissionQueue;
  submit(payload: ReadingSubmission): Promise<ReadingSubmissionResponse>;
  now?: () => number;
  schedule?: Schedule;
  cancelSchedule?: CancelSchedule;
  /** Active authenticated user identity; scopes queue reads/writes to prevent cross-user replay. */
  getOwnerId?: () => string | null;
  /** Current device connectivity; when false, save() persists and resolves immediately as queued. */
  isOnline?: () => boolean;
  /** Called after a confirmed success, before the caller refreshes queries. */
  onSubmitted?(response: ReadingSubmissionResponse, record: QueuedSubmission): void | Promise<void>;
  /**
   * Called after a confirmed success, for local artifacts such as a queued
   * meter photo. Never called while a submission is still queued or retrying.
   */
  deleteImage?(payload: ReadingSubmission): void | Promise<void>;
};

/**
 * Owns the queued -> uploading -> submitted lifecycle. Every state change is
 * written to the durable queue first, so a crash or restart resumes safely
 * with the same client submission id and payload.
 */
export class SubmissionCoordinator {
  private readonly serializeWrite = createSerializer();
  private readonly serializeUpload = createSerializer();
  private activeUploads = 0;
  private drainPending = false;
  private timer: unknown = null;
  private scheduleGeneration = 0;
  private listeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly schedule: Schedule;
  private readonly cancelSchedule: CancelSchedule;

  constructor(private readonly deps: CoordinatorDeps) {
    this.now = deps.now ?? Date.now;
    this.schedule = deps.schedule ?? ((callback, delayMs) => setTimeout(callback, delayMs));
    this.cancelSchedule =
      deps.cancelSchedule ??
      ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  /** Notifies UI after any queue change. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Cancel any scheduled retry timer and invalidate in-flight timer scheduling. */
  cancelScheduled(): void {
    this.scheduleGeneration += 1;
    if (this.timer != null) {
      this.cancelSchedule(this.timer);
      this.timer = null;
    }
  }

  /** All durable records for the active reader, oldest first. */
  list(): Promise<QueuedSubmission[]> {
    return this.deps.queue.list(this.currentOwner());
  }

  /**
   * Persist the observation before uploading, then attempt it once if online and
   * no upload is already in flight. An unchanged resave (same UUID) keeps its
   * original identity; a corrected needs-attention draft is allowed to update,
   * but a conflict never is.
   */
  async save(payload: ReadingSubmission): Promise<SubmissionOutcome> {
    const persisted = await this.serializeWrite(async () => {
      const ownerId = this.currentOwner();
      if (ownerId === null) throw new SessionExpiredError();
      const now = this.now();
      const existing = (await this.deps.queue.list(ownerId)).find(
        (record) => record.clientSubmissionId === payload.client_submission_id
      );
      if (existing?.status === "conflict") {
        return {
          conflict: {
            status: "conflict" as const,
            record: existing,
            error: {
              message: existing.lastError ?? "This submission conflicts with an earlier reading.",
              status: 409,
              fields: {},
            },
            failure: "conflict" as const,
          },
          record: null,
        };
      }

      const record: QueuedSubmission = {
        clientSubmissionId: payload.client_submission_id,
        payload,
        status: "queued",
        attempts: existing?.attempts ?? 0,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        nextAttemptAt: now,
        lastError: existing?.lastError ?? null,
        lastErrorStatus: existing?.lastErrorStatus ?? null,
        serverReadingId: existing?.serverReadingId ?? null,
        ...(ownerId !== undefined ? { ownerId } : {}),
      };
      await this.deps.queue.put(record);
      this.notify();
      return { conflict: null, record };
    });

    if (persisted.conflict) return persisted.conflict;
    const record = persisted.record;

    if (this.deps.isOnline && !this.deps.isOnline()) {
      return { status: "queued", record };
    }

    if (this.activeUploads > 0) {
      this.drainPending = true;
      return { status: "queued", record };
    }

    this.activeUploads += 1;
    return this.serializeUpload(async () => {
      let shouldDrain = false;
      try {
        const outcome = await this.attempt(record);
        if (outcome.failure !== "authentication") {
          if (this.drainPending) {
            this.drainPending = false;
            shouldDrain = true;
          } else {
            this.scheduleNext();
          }
        }
        return outcome;
      } finally {
        this.activeUploads -= 1;
        if (shouldDrain) void this.sync();
      }
    });
  }

  /** Retry every eligible record in order; automatic triggers use this. */
  sync(options: { force?: boolean; only?: string } = {}): Promise<void> {
    this.activeUploads += 1;
    return this.serializeUpload(async () => {
      try {
        await this.drainQueue(options);
      } finally {
        this.activeUploads -= 1;
      }
    });
  }

  private async drainQueue(options: { force?: boolean; only?: string }): Promise<void> {
    const ownerId = this.currentOwner();
    if (ownerId === null) return;
    let currentOptions = options;
    while (true) {
      this.drainPending = false;
      const records = await this.deps.queue.list(ownerId);
      for (const record of records) {
        if (this.currentOwner() !== ownerId) return;
        if (currentOptions.only && record.clientSubmissionId !== currentOptions.only) continue;
        if (!isRetryableStatus(record.status)) continue;
        if (!currentOptions.force && record.nextAttemptAt > this.now()) continue;
        const outcome = await this.attempt(record);
        // Authentication recovery belongs to the sign-in flow, not the queue.
        if (outcome.failure === "authentication") return;
      }
      if (!this.drainPending || this.currentOwner() !== ownerId) break;
      currentOptions = { force: false };
    }
    if (this.currentOwner() === ownerId) this.scheduleNext();
  }

  /** Explicit user action: ignore backoff and try queued work now. Pass an id to retry one entry. */
  async retryNow(clientSubmissionId?: string): Promise<void> {
    await this.sync({ force: true, only: clientSubmissionId });
  }

  private async attempt(record: QueuedSubmission): Promise<SubmissionOutcome> {
    const startedAt = this.now();
    const uploading: QueuedSubmission = {
      ...record,
      status: "uploading",
      attempts: record.attempts + 1,
      updatedAt: startedAt,
      nextAttemptAt: startedAt,
    };
    await this.deps.queue.put(uploading);
    this.notify();

    try {
      const response = await this.deps.submit(uploading.payload);
      const submitted: QueuedSubmission = {
        ...uploading,
        serverReadingId: response.reading_id,
        lastError: null,
        lastErrorStatus: null,
        updatedAt: this.now(),
      };
      // Keep the server reading id on record until the queue row is cleared.
      await this.deps.queue.put(submitted);
      await this.deps.queue.remove(record.clientSubmissionId);
      this.notify();
      try {
        await this.deps.deleteImage?.(uploading.payload);
      } catch {
        // An orphaned local image is harmless; the record is already cleared.
      }
      try {
        await this.deps.onSubmitted?.(response, submitted);
      } catch {
        // A refresh failure must not turn a confirmed server success into an error.
      }
      return { status: "submitted", record: submitted, response };
    } catch (error) {
      const failure = classifyFailure(error);
      const failedAt = this.now();
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Couldn't reach the server. Check your connection.";
      const updated: QueuedSubmission = {
        ...uploading,
        status: statusFor(failure),
        updatedAt: failedAt,
        nextAttemptAt:
          failure === "retryable"
            ? failedAt + backoffDelay(uploading.attempts)
            : failure === "authentication"
              ? failedAt + MAX_BACKOFF_MS
              : failedAt,
        lastError: message,
        lastErrorStatus: error instanceof ApiError ? error.status : null,
      };
      await this.deps.queue.put(updated);
      this.notify();
      return {
        status: statusFor(failure),
        record: updated,
        failure,
        error: {
          message,
          status: error instanceof ApiError ? error.status : null,
          fields: error instanceof ApiError ? error.fields : {},
        },
      };
    }
  }

  /** Wake up when the oldest queued record's backoff expires. */
  private scheduleNext() {
    this.cancelScheduled();
    const ownerId = this.currentOwner();
    if (ownerId === null) return;
    const generation = this.scheduleGeneration;
    this.deps.queue
      .list(ownerId)
      .then((records) => {
        if (generation !== this.scheduleGeneration || this.currentOwner() !== ownerId) return;
        const pending = records.filter((record) => record.status === "queued");
        if (pending.length === 0) return;
        const nextAt = Math.min(...pending.map((record) => record.nextAttemptAt));
        const delay = Math.max(0, nextAt - this.now());
        this.timer = this.schedule(() => {
          this.timer = null;
          void this.sync();
        }, delay);
      })
      .catch(() => {});
  }

  private currentOwner(): string | null | undefined {
    return this.deps.getOwnerId ? this.deps.getOwnerId() : undefined;
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }
}

function createSerializer() {
  let chain: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task);
    chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };
}

function statusFor(failure: FailureKind): "queued" | "conflict" | "needs_attention" {
  if (failure === "conflict") return "conflict";
  if (failure === "needs_attention") return "needs_attention";
  return "queued";
}

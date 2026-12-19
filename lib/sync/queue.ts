import type { ReadingSubmission } from "@/lib/api/types";

/**
 * Queue state for one reading. Retryability is defined by `isRetryableStatus`;
 * `conflict` and `needs_attention` need the reader to act.
 */
export type SubmissionStatus = "queued" | "uploading" | "conflict" | "needs_attention";

/** `queued` and `uploading` are retryable; the other states need the reader to act. */
export const isRetryableStatus = (status: SubmissionStatus): boolean =>
  status === "queued" || status === "uploading";

/** Plain field language for a queue state. */
export const SYNC_STATUS_LABEL: Record<SubmissionStatus, string> = {
  queued: "Waiting to sync",
  uploading: "Uploading",
  conflict: "Conflict",
  needs_attention: "Needs attention",
};

/** One durable submission: full payload plus everything sync needs to resume. */
export type QueuedSubmission = {
  clientSubmissionId: string;
  payload: ReadingSubmission;
  status: SubmissionStatus;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  nextAttemptAt: number;
  lastError: string | null;
  /** HTTP status of the last failed attempt; diagnostics only, never shown first. */
  lastErrorStatus: number | null;
  serverReadingId: number | null;
  /** Authenticated reader identity that recorded this submission, for multi-user isolation. */
  ownerId?: string | null;
};

/**
 * Durable submission queue behind the data/sync seam (fake this in tests).
 * Records survive app restarts; the queue is the source of truth for retries.
 */
export interface SubmissionQueue {
  /** Oldest first, so submissions replay in capture order. Scoped by ownerId when provided. */
  list(ownerId?: string | null): Promise<QueuedSubmission[]>;
  /** Insert or replace one record by client submission id. */
  put(record: QueuedSubmission): Promise<void>;
  remove(clientSubmissionId: string): Promise<void>;
}

/** In-memory queue used by tests and as a fake durable store. */
export function createMemoryQueue(initial: QueuedSubmission[] = []): SubmissionQueue {
  const records = new Map(initial.map((record) => [record.clientSubmissionId, { ...record }]));
  return {
    async list(ownerId) {
      if (ownerId === null) return [];
      const items =
        typeof ownerId === "string"
          ? [...records.values()].filter((record) => record.ownerId === ownerId)
          : [...records.values()];
      return items.sort((a, b) => a.createdAt - b.createdAt);
    },
    async put(record) {
      records.set(record.clientSubmissionId, { ...record });
    },
    async remove(clientSubmissionId) {
      records.delete(clientSubmissionId);
    },
  };
}

/** Composite lookup key for a stop's queued submission. */
export const stopQueueKey = (accountNumber: string, billingPeriod: string) =>
  `${accountNumber}\u0000${billingPeriod}`;

/** Pre-index queued records by (account_number, billing_period) for O(1) stop lookup. */
export function indexQueuedByStop(records: QueuedSubmission[]): Map<string, QueuedSubmission> {
  const index = new Map<string, QueuedSubmission>();
  for (const record of records) {
    const key = stopQueueKey(record.payload.account_number, record.payload.billing_period);
    if (!index.has(key)) index.set(key, record);
  }
  return index;
}

/** The queued record for a stop, if its reading has not reached the server yet. */
export function queuedForStop(
  records: QueuedSubmission[],
  accountNumber: string,
  billingPeriod: string
): QueuedSubmission | null {
  return (
    records.find(
      (record) =>
        record.payload.account_number === accountNumber &&
        record.payload.billing_period === billingPeriod
    ) ?? null
  );
}

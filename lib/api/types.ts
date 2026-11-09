export type TokenPair = {
  access: string;
  refresh: string;
};

export type TokenRefreshResponse = {
  access: string;
};

export type LoginCredentials = {
  username: string;
  password: string;
};

export type ApiErrorBody = {
  detail?: string;
  code?: string;
  [field: string]: unknown;
};

/** Structured Meter Condition values accepted by the backend. */
export type MeterCondition =
  | "normal"
  | "damaged"
  | "leaking"
  | "inaccessible"
  | "suspected_tampering"
  | "other";

/**
 * One online Meter Reading submission. JSON only until a meter photo is
 * attached; `image_uri` is the local durable file path of that photo and is
 * never sent as a JSON field — with one present the client submits multipart
 * form data instead.
 */
export type ReadingSubmission = {
  account_number: string;
  meter_serial_number: string;
  billing_period: string;
  reading_date: string;
  current_reading: string;
  meter_condition: MeterCondition;
  remarks: string;
  client_submission_id: string;
  image_uri?: string;
};

/** Current-period Reading Review Status for one Route Stop (server-authoritative). */
export type ReadingState = "not_started" | "pending" | "held" | "approved" | "rejected";

/**
 * One ordered active Route Stop enriched with current-period reading state.
 * Mirrors WorklistStopSerializer (backend apps/billing/serializers/worklist.py).
 * Decimal fields arrive as strings; the client displays them verbatim and
 * never recomputes consumption, abnormal status, or review state locally.
 */
export type WorklistStop = {
  route_stop_id: number;
  sequence: number;
  account_number: string;
  customer_name: string;
  address: string;
  barangay: string;
  account_status: string;
  meter_serial_number: string;
  meter_initial_reading: string;
  meter_is_active: boolean;
  is_writable: boolean;
  previous_reading: string;
  reading_state: ReadingState;
  reading_id: number | null;
  current_reading: string | null;
  consumption: string | null;
  is_abnormal: boolean;
  meter_condition: string | null;
  has_image: boolean;
  image_url: string | null;
};

/**
 * One active Route Assignment with ordered stops and server-computed progress.
 * Mirrors WorklistAssignmentSerializer. The list endpoint returns a bare array.
 */
export type WorklistAssignment = {
  assignment_id: number;
  route_id: number;
  route_name: string;
  route_code: string;
  billing_period: string;
  status: string;
  total_stops: number;
  completed_stops: number;
  remaining_stops: number;
  stops: WorklistStop[];
};

/**
 * One submitted reading from the read-only history endpoint. Mirrors
 * ReadingHistorySerializer; every outcome value is server-authoritative.
 */
export type ReadingHistoryEntry = {
  reading_id: number;
  status: Exclude<ReadingState, "not_started">;
  account_number: string;
  meter_serial_number: string;
  billing_period: string;
  reading_date: string;
  current_reading: string;
  previous_reading: string;
  consumption: string;
  is_abnormal: boolean;
  meter_condition: MeterCondition;
  route_stop_id: number | null;
  remarks: string;
  rejection_reason: string;
  client_submission_id: string | null;
  is_billable: boolean;
  has_image: boolean;
  image_url: string | null;
};

/**
 * Server-authoritative submission result. Mirrors PlumberReadingResponseSerializer;
 * decimals are strings and every calculated value is displayed verbatim.
 */
export type ReadingSubmissionResponse = {
  reading_id: number;
  status: Exclude<ReadingState, "not_started">;
  account_number: string;
  meter_serial_number: string;
  billing_period: string;
  reading_date: string;
  current_reading: string;
  previous_reading: string;
  consumption: string;
  is_abnormal: boolean;
  meter_condition: MeterCondition;
  route_stop_id: number | null;
  remarks: string;
  tariff: {
    id: number;
    name: string;
    version: string;
    effective_date: string;
  } | null;
  /** Preview only; submission does not create a Bill. */
  estimated_amount: string | null;
  breakdown: Record<string, unknown>[];
  client_submission_id: string | null;
  idempotent_replay: boolean;
  meter_image: string | null;
};

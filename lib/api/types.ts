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

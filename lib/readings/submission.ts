import type { MeterCondition, ReadingState, WorklistStop } from "@/lib/api/types";

/** Display labels for the server-authoritative Reading Review Status. */
export const REVIEW_LABEL: Record<ReadingState, string> = {
  not_started: "Not started",
  pending: "Pending",
  held: "Held",
  approved: "Approved",
  rejected: "Rejected",
};

/** Structured Meter Condition choices in backend enum order. */
export const METER_CONDITIONS: { value: MeterCondition; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "damaged", label: "Damaged" },
  { value: "leaking", label: "Leaking" },
  { value: "inaccessible", label: "Inaccessible" },
  { value: "suspected_tampering", label: "Suspected tampering" },
  { value: "other", label: "Other" },
];

export type ReadingInput =
  | { ok: true; value: string }
  | { ok: false; message: string };

/**
 * Client-side gate before the server: numeric, non-negative, at most three
 * decimal places. The server remains authoritative for all calculation.
 */
export function validateReadingInput(input: string): ReadingInput {
  const value = input.trim();
  if (!value) return { ok: false, message: "Enter the current meter reading." };
  if (!/^\d*(\.\d{0,3})?$/.test(value) || !/\d/.test(value)) {
    return { ok: false, message: "Use numbers only, up to 3 decimal places." };
  }
  const normalized = value.startsWith(".")
    ? `0${value}`
    : value.endsWith(".")
      ? value.slice(0, -1)
      : value;
  return { ok: true, value: normalized };
}

/** Plain-language reason a stop cannot accept a new reading this period. */
export function stopLockReason(stop: WorklistStop): string {
  if (stop.is_writable) return "";
  if (stop.reading_state !== "not_started") {
    return "A reading already exists for this period.";
  }
  if (!stop.meter_is_active) return "The meter is inactive.";
  return "This stop is locked for the current period.";
}

/** The current observation date as YYYY-MM-DD in the device's local time. */
export function observationDate(now = new Date()): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** One stable UUID per capture session, reused if the reader retries. */
export function createClientSubmissionId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  try {
    // expo-crypto backs the UUID on device; the lazy require keeps tests off the native module.
    const uuid = crypto?.randomUUID?.() ?? require("expo-crypto").randomUUID();
    if (uuid) return uuid;
  } catch {
    // Native crypto unavailable; fall through to the local generator.
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    return (char === "x" ? random : (random & 0x3) | 0x8).toString(16);
  });
}

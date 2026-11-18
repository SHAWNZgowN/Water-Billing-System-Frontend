import { fireEvent, render } from "@testing-library/react-native";
import { SyncScreen } from "@/app/(tabs)/sync";
import type { QueuedSubmission } from "@/lib/sync/queue";
import type { ReadingSubmission } from "@/lib/api/types";

const submission = (overrides: Partial<ReadingSubmission> = {}): ReadingSubmission => ({
  account_number: "ACC-2026-001",
  meter_serial_number: "MTR-2026-001",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "120.500",
  meter_condition: "normal",
  remarks: "",
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  ...overrides,
});

const record = (overrides: Partial<QueuedSubmission> = {}): QueuedSubmission => ({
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

const renderSync = async (
  overrides: {
    records?: QueuedSubmission[];
    submitted?: QueuedSubmission[];
    online?: boolean;
  } = {}
) => {
  const onRetry = jest.fn();
  const onOpenHistory = jest.fn();
  const screen = await render(
    <SyncScreen
      records={overrides.records ?? []}
      submitted={overrides.submitted ?? []}
      online={overrides.online ?? true}
      onRetry={onRetry}
      onOpenHistory={onOpenHistory}
    />
  );
  return { screen, onRetry, onOpenHistory };
};

describe("Sync screen", () => {
  it("lists each entry with its plain-language state", async () => {
    const { screen } = await renderSync({
      records: [
        record({ clientSubmissionId: "id-queued", payload: submission({ account_number: "ACC-1" }) }),
        record({
          clientSubmissionId: "id-uploading",
          status: "uploading",
          payload: submission({ account_number: "ACC-2" }),
        }),
      ],
    });

    expect(screen.getByText("ACC-1 \u00B7 Waiting to sync")).toBeTruthy();
    expect(screen.getByText("ACC-2 \u00B7 Uploading")).toBeTruthy();
  });

  it("offers Retry Now per retryable entry and targets only that entry", async () => {
    const { screen, onRetry } = await renderSync({
      records: [
        record({ clientSubmissionId: "id-a", payload: submission({ account_number: "ACC-1" }) }),
        record({
          clientSubmissionId: "id-b",
          status: "uploading",
          payload: submission({ account_number: "ACC-2" }),
        }),
      ],
    });

    fireEvent.press(screen.getByLabelText("Retry now ACC-2"));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith("id-b");
  });

  it("renders a conflict with field language and diagnostics, and no retry or overwrite", async () => {
    const { screen, onRetry } = await renderSync({
      records: [
        record({
          status: "conflict",
          attempts: 3,
          lastError: "A reading already exists for this meter and period.",
          lastErrorStatus: 409,
        }),
      ],
    });

    expect(screen.getByText("ACC-2026-001 \u00B7 Conflict")).toBeTruthy();
    expect(screen.getByText(/The server already recorded a reading for this meter and period/)).toBeTruthy();
    expect(screen.getByText(/Diagnostics \u00B7 HTTP 409: A reading already exists/)).toBeTruthy();
    expect(screen.getByText(/No retry or overwrite/)).toBeTruthy();
    expect(screen.queryByLabelText("Retry now ACC-2026-001")).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("explains a needs-attention entry in field language with the code as diagnostics", async () => {
    const { screen } = await renderSync({
      records: [
        record({
          status: "needs_attention",
          lastError: "Current reading must be greater than or equal to the previous reading.",
          lastErrorStatus: 400,
        }),
      ],
    });

    expect(screen.getByText(/The server rejected this reading before saving it/)).toBeTruthy();
    expect(screen.getByText(/Diagnostics \u00B7 HTTP 400/)).toBeTruthy();
    expect(screen.queryByLabelText("Retry now ACC-2026-001")).toBeNull();
  });

  it("shows the offline indicator and queued-count summary", async () => {
    const { screen } = await renderSync({
      online: false,
      records: [record(), record({ clientSubmissionId: "id-b" })],
    });

    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.getByText("2 readings waiting to upload.")).toBeTruthy();
  });

  it("turns the summary destructive while a conflict exists", async () => {
    const { screen } = await renderSync({
      records: [record({ status: "conflict", lastError: "Conflict", lastErrorStatus: 409 })],
    });

    const summary = screen.getByText("1 reading needs your attention before syncing.");
    expect(summary.props.accessibilityRole).toBe("alert");
  });

  it("counts a needs-attention entry in the summary instead of claiming all clear", async () => {
    const { screen } = await renderSync({
      records: [
        record({
          status: "needs_attention",
          lastError: "Current reading must be greater than or equal to the previous reading.",
          lastErrorStatus: 400,
        }),
      ],
    });

    const summary = screen.getByText(
      "1 reading was rejected by the server. Check the details and record again."
    );
    expect(summary.props.accessibilityRole).toBe("alert");
  });

  it("presents image-carrying entries with photo clarity and retry safety", async () => {
    const { screen } = await renderSync({
      records: [
        record({
          payload: submission({ image_uri: "file://documents/meter-photos/id.jpg" }),
        }),
      ],
    });

    expect(screen.getByText("Meter photo attached")).toBeTruthy();
    expect(screen.getByText(/Retrying keeps your saved photo until the server accepts/)).toBeTruthy();
  });

  it("shows submitted entries and links through to history", async () => {
    const { screen, onOpenHistory } = await renderSync({
      submitted: [
        record({
          status: "queued",
          serverReadingId: 42,
          payload: submission({ image_uri: "file://documents/meter-photos/id.jpg" }),
        }),
      ],
    });

    expect(screen.getByText("ACC-2026-001 \u00B7 Submitted")).toBeTruthy();
    expect(screen.getByText(/Saved on the server/)).toBeTruthy();
    expect(screen.getByText("Meter photo attached")).toBeTruthy();
    expect(screen.queryByLabelText("Retry now ACC-2026-001")).toBeNull();

    fireEvent.press(screen.getByLabelText("View submitted readings in History"));
    expect(onOpenHistory).toHaveBeenCalledTimes(1);
  });

  it("keeps the empty state in field language", async () => {
    const { screen } = await renderSync();

    expect(screen.getByText("Nothing waiting to sync.")).toBeTruthy();
    expect(screen.queryByLabelText(/Retry now/)).toBeNull();
  });
});

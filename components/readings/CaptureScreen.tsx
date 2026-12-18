import { useRef, useState } from "react";
import { Image, Pressable, ScrollView, TextInput, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { FadeIn, FadeOut, SlideIn } from "@/components/motion";
import type {
  MeterCondition,
  ReadingSubmission,
  ReadingSubmissionResponse,
  WorklistStop,
} from "@/lib/api/types";
import type { SubmissionOutcome } from "@/lib/sync/coordinator";
import { SYNC_STATUS_LABEL, type QueuedSubmission } from "@/lib/sync/queue";
import {
  durablePhotoDestination,
  durablePhotoStore,
  imageManipulatorCompressor,
  preparePhoto,
} from "@/lib/readings/photo";
import {
  METER_CONDITIONS,
  REVIEW_LABEL,
  createClientSubmissionId,
  observationDate,
  stopLockReason,
  validateReadingInput,
} from "@/lib/readings/submission";

type SubmissionSaver = {
  save(payload: ReadingSubmission): Promise<SubmissionOutcome>;
};

const FORM_MESSAGE = "Check the highlighted fields and try again.";
const PERMISSION_MESSAGE =
  "You don't have permission to submit readings for this stop. Ask your supervisor.";

/**
 * Full-screen numeric reading capture. The reading is saved to the durable
 * queue before upload; a failed upload stays visible as queued or conflict.
 */
export function CaptureScreen({
  stop,
  billingPeriod,
  draft,
  sync,
  onDone,
}: {
  stop: WorklistStop;
  billingPeriod: string;
  /** A rejected draft to correct; its submission id is reused so a resave replaces it. */
  draft?: ReadingSubmission;
  sync: SubmissionSaver;
  onDone?: () => void;
}) {
  const [reading, setReading] = useState(draft?.current_reading ?? "");
  const [condition, setCondition] = useState<MeterCondition>(draft?.meter_condition ?? "normal");
  const [remarks, setRemarks] = useState(draft?.remarks ?? "");
  const [readingError, setReadingError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ReadingSubmissionResponse | null>(null);
  const [queued, setQueued] = useState<QueuedSubmission | null>(null);
  const [conflict, setConflict] = useState<QueuedSubmission | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(draft?.image_uri ?? null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const cameraRef = useRef<CameraView>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  // Stable for this capture session so a resave keeps the same submission identity.
  const [submissionId] = useState(() => draft?.client_submission_id ?? createClientSubmissionId());
  // A corrected draft keeps its original observation date; the UI cannot edit it.
  const readingDate = draft?.reading_date ?? observationDate();

  const openCamera = async () => {
    setMessage(null);
    const permission = cameraPermission?.granted
      ? cameraPermission
      : await requestCameraPermission();
    if (permission.granted) {
      setCameraOpen(true);
    } else {
      setMessage(
        permission.canAskAgain === false
          ? "Camera access is blocked. Enable camera permission in your device settings to attach a meter photo."
          : "Camera access is needed to attach a meter photo."
      );
    }
  };

  const takePhoto = async () => {
    if (!cameraRef.current || photoBusy) return;
    setPhotoBusy(true);
    try {
      const shot = await cameraRef.current.takePictureAsync();
      if (!shot?.uri) throw new Error("The camera did not return a photo.");
      // Compress under the upload cap and move out of the cache before the
      // reading can be queued, so a restart can never orphan the photo.
      const durable = await preparePhoto(
        shot.uri,
        durablePhotoDestination(submissionId),
        durablePhotoStore,
        imageManipulatorCompressor
      );
      setPhotoUri(durable);
      setCameraOpen(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Couldn't save the photo.");
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = () => {
    if (photoUri) void durablePhotoStore.remove(photoUri);
    setPhotoUri(null);
  };

  const submit = async () => {
    if (submitting || !stop.is_writable) return;
    const parsed = validateReadingInput(reading);
    if (!parsed.ok) {
      setReadingError(parsed.message);
      setFieldErrors({});
      setMessage(null);
      return;
    }

    setReadingError(null);
    setFieldErrors({});
    setMessage(null);
    setSubmitting(true);
    try {
      const outcome = await sync.save({
        account_number: stop.account_number,
        meter_serial_number: stop.meter_serial_number,
        billing_period: billingPeriod,
        reading_date: readingDate,
        current_reading: parsed.value,
        meter_condition: condition,
        remarks: remarks.trim(),
        client_submission_id: submissionId,
        image_uri: photoUri ?? undefined,
      });

      if (outcome.status === "submitted" && outcome.response) {
        setResult(outcome.response);
      } else if (outcome.status === "queued") {
        setQueued(outcome.record);
      } else if (outcome.status === "conflict") {
        setConflict(outcome.record);
      } else {
        const fields = outcome.error?.fields ?? {};
        setFieldErrors(fields);
        if (outcome.error?.status === 403) {
          setMessage(PERMISSION_MESSAGE);
        } else if (outcome.error?.status === 400) {
          setMessage(fields.non_field_errors?.[0] ?? FORM_MESSAGE);
        } else {
          setMessage(outcome.error?.message ?? FORM_MESSAGE);
        }
      }
    } catch {
      // The durable queue write itself failed, so nothing is safe yet.
      setMessage("Couldn't save the reading on this device. Try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (cameraOpen) {
    return (
      <View className="flex-1 bg-black">
        <FadeOut duration="fast" style={{ flex: 1 }}>
          <SlideIn style={{ flex: 1 }}>
            <CameraView ref={cameraRef} style={{ flex: 1 }} facing="back" />
            <View className="flex-row justify-center gap-3 p-4">
              <Button
                accessibilityLabel="Cancel photo"
                variant="outline"
                disabled={photoBusy}
                onPress={() => setCameraOpen(false)}
              >
                <Text>Cancel</Text>
              </Button>
              <Button accessibilityLabel="Take photo" disabled={photoBusy} onPress={takePhoto}>
                <Text>{photoBusy ? "Saving\u2026" : "Take photo"}</Text>
              </Button>
            </View>
          </SlideIn>
        </FadeOut>
      </View>
    );
  }

  if (result) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <FadeIn style={{ gap: 12 }}>
          <Text variant="h2" className="text-foreground">
            Reading submitted
          </Text>
          <Text accessibilityRole="status" className="text-base text-foreground">
            #{stop.sequence} {stop.account_number} {"\u00B7"} {stop.customer_name}
          </Text>
          <Text className="text-base text-foreground">
            Review status: {REVIEW_LABEL[result.status]}
          </Text>
          <Text className="text-base text-foreground">
            This reading is now in the supervisor review workflow.
          </Text>
          <View className="gap-1 rounded-md border border-border bg-card p-3">
            <Text className="text-sm text-muted">
              Period {result.billing_period} {"\u00B7"} Reading date {result.reading_date}
            </Text>
            <Text className="text-base text-foreground">
              Previous reading: {result.previous_reading}
            </Text>
            <Text className="text-base text-foreground">
              Current reading: {result.current_reading}
            </Text>
            <Text className="text-base text-foreground">Consumption: {result.consumption}</Text>
            {result.is_abnormal ? (
              <Text className="text-sm font-medium text-foreground">
                The server flagged this consumption as abnormal for review.
              </Text>
            ) : null}
            {result.estimated_amount != null ? (
              <Text className="text-base text-foreground">
                Estimated amount: {result.estimated_amount} (preview, not a bill)
              </Text>
            ) : null}
            <Text className="text-sm text-muted">Reading ID {result.reading_id}</Text>
          </View>
          <Button accessibilityLabel="Back to stops" onPress={onDone}>
            <Text>Back to stops</Text>
          </Button>
        </FadeIn>
      </ScrollView>
    );
  }

  if (conflict) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <FadeIn style={{ gap: 12 }}>
          <Text variant="h2" className="text-foreground">
            Reading conflict
          </Text>
          <Text accessibilityRole="alert" className="text-base text-foreground">
            This reading conflicts with an earlier submission. It is kept on this device and will
            not be retried automatically. Review it in the Sync tab before trying again.
          </Text>
          <QueuedSummary stop={stop} record={conflict} />
          <Button accessibilityLabel="Back to stops" onPress={onDone}>
            <Text>Back to stops</Text>
          </Button>
        </FadeIn>
      </ScrollView>
    );
  }

  if (queued) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <FadeIn style={{ gap: 12 }}>
          <Text variant="h2" className="text-foreground">
            Saved for sync
          </Text>
          <Text accessibilityRole="status" className="text-base text-foreground">
            This reading is saved on this device. It will upload automatically when the server is
            reachable.
          </Text>
          <QueuedSummary stop={stop} record={queued} />
          <Button accessibilityLabel="Back to stops" onPress={onDone}>
            <Text>Back to stops</Text>
          </Button>
        </FadeIn>
      </ScrollView>
    );
  }

  if (!stop.is_writable) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <Text variant="h2" className="text-foreground">
          Reading locked
        </Text>
        <Text accessibilityRole="alert" className="text-base text-foreground">
          This stop is not writable. {stopLockReason(stop)}
        </Text>
        <Button accessibilityLabel="Back to stops" variant="outline" onPress={onDone}>
          <Text>Back to stops</Text>
        </Button>
      </ScrollView>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
      <Text variant="h2" className="text-foreground">
        {draft ? "Fix reading" : "Record reading"}
      </Text>
      <Text className="text-lg font-semibold text-foreground">
        #{stop.sequence} {stop.account_number} {"\u00B7"} {stop.customer_name}
      </Text>
      <Text className="text-sm text-muted">
        {stop.address}, {stop.barangay}
      </Text>
      <Text className="text-sm text-muted">
        Meter {stop.meter_serial_number} {"\u00B7"} Period {billingPeriod} {"\u00B7"} Reading
        date {readingDate}
      </Text>
      <Text className="text-base text-foreground">Previous reading: {stop.previous_reading}</Text>

      <Text className="text-sm font-medium text-foreground">Current reading</Text>
      <TextInput
        accessibilityLabel="Current reading"
        className="h-12 rounded-md border border-border bg-card px-4 text-foreground"
        editable={!submitting}
        keyboardType="decimal-pad"
        onChangeText={(value) => {
          setReading(value);
          setReadingError(null);
          setFieldErrors((current) => ({ ...current, current_reading: [] }));
        }}
        placeholder="0.000"
        placeholderTextColor="#718198"
        value={reading}
      />
      {readingError ?? fieldErrors.current_reading?.[0] ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {readingError ?? fieldErrors.current_reading?.[0]}
        </Text>
      ) : null}

      <Text className="text-sm font-medium text-foreground">Meter condition</Text>
      <View className="flex-row flex-wrap gap-2">
        {METER_CONDITIONS.map((option) => {
          const selected = condition === option.value;
          return (
            <Pressable
              key={option.value}
              accessibilityLabel={option.label}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              disabled={submitting}
              onPress={() => setCondition(option.value)}
              className={`rounded-md border px-3 py-2 ${
                selected ? "border-primary bg-primary" : "border-border bg-card"
              }`}
            >
              <Text className={selected ? "text-primary-foreground" : "text-foreground"}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text className="text-sm font-medium text-foreground">Remarks (optional)</Text>
      <TextInput
        accessibilityLabel="Remarks"
        className="min-h-20 rounded-md border border-border bg-card px-4 py-3 text-foreground"
        editable={!submitting}
        multiline
        onChangeText={setRemarks}
        placeholder="Anything the supervisor should know"
        placeholderTextColor="#718198"
        value={remarks}
      />

      <Text className="text-sm font-medium text-foreground">Meter photo (optional)</Text>
      {photoUri ? (
        <View className="gap-2">
          <Image
            accessibilityLabel="Meter photo preview"
            className="h-40 w-full rounded-md bg-card"
            source={{ uri: photoUri }}
            resizeMode="cover"
          />
          <Button
            accessibilityLabel="Remove photo"
            variant="outline"
            disabled={submitting}
            onPress={removePhoto}
          >
            <Text>Remove photo</Text>
          </Button>
        </View>
      ) : (
        <Button
          accessibilityLabel="Add photo"
          variant="outline"
          disabled={submitting}
          onPress={openCamera}
        >
          <Text>Add photo</Text>
        </Button>
      )}

      {fieldErrors.account_number?.[0] ?? fieldErrors.meter_serial_number?.[0] ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {fieldErrors.account_number?.[0] ?? fieldErrors.meter_serial_number?.[0]}
        </Text>
      ) : null}
      {fieldErrors.billing_period?.[0] ?? fieldErrors.reading_date?.[0] ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {fieldErrors.billing_period?.[0] ?? fieldErrors.reading_date?.[0]}
        </Text>
      ) : null}
      {message ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {message}
        </Text>
      ) : null}

      <Button accessibilityLabel="Save reading" disabled={submitting} onPress={submit}>
        <Text>{submitting ? "Saving\u2026" : "Save reading"}</Text>
      </Button>
    </ScrollView>
  );
}

function QueuedSummary({ stop, record }: { stop: WorklistStop; record: QueuedSubmission }) {
  return (
    <View className="gap-1 rounded-md border border-border bg-card p-3">
      <Text className="text-base text-foreground">
        #{stop.sequence} {stop.account_number} {"\u00B7"} {stop.customer_name}
      </Text>
      <Text className="text-sm text-foreground">
        Status: {SYNC_STATUS_LABEL[record.status]}
      </Text>
      <Text className="text-sm text-muted">
        Last updated {new Date(record.updatedAt).toLocaleString()} {"\u00B7"} Attempts{" "}
        {record.attempts}
      </Text>
      <Text className="text-sm text-muted">Submission ID {record.clientSubmissionId}</Text>
    </View>
  );
}

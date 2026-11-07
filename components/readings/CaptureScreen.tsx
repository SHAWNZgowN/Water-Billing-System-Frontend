import { useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { ApiError, apiClient, type ApiClient } from "@/lib/api/client";
import type {
  MeterCondition,
  ReadingSubmissionResponse,
  WorklistStop,
} from "@/lib/api/types";
import {
  METER_CONDITIONS,
  REVIEW_LABEL,
  createClientSubmissionId,
  observationDate,
  stopLockReason,
  validateReadingInput,
} from "@/lib/readings/submission";

type SubmitClient = Pick<ApiClient, "submitReading">;

const FORM_MESSAGE = "Check the highlighted fields and try again.";
const PERMISSION_MESSAGE =
  "You don't have permission to submit readings for this stop. Ask your supervisor.";

/** Full-screen numeric reading capture with online submission only. */
export function CaptureScreen({
  stop,
  billingPeriod,
  client = apiClient,
  onDone,
}: {
  stop: WorklistStop;
  billingPeriod: string;
  client?: SubmitClient;
  onDone?: () => void;
}) {
  const [reading, setReading] = useState("");
  const [condition, setCondition] = useState<MeterCondition>("normal");
  const [remarks, setRemarks] = useState("");
  const [readingError, setReadingError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ReadingSubmissionResponse | null>(null);
  // Stable for this capture session so an online retry cannot duplicate a reading.
  const [submissionId] = useState(createClientSubmissionId);
  const readingDate = observationDate();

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
      const response = await client.submitReading({
        account_number: stop.account_number,
        meter_serial_number: stop.meter_serial_number,
        billing_period: billingPeriod,
        reading_date: readingDate,
        current_reading: parsed.value,
        meter_condition: condition,
        remarks: remarks.trim(),
        client_submission_id: submissionId,
      });
      setResult(response);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 403) {
          setMessage(PERMISSION_MESSAGE);
        } else if (error.status === 400) {
          setFieldErrors(error.fields);
          setMessage(error.fields.non_field_errors?.[0] ?? FORM_MESSAGE);
        } else if (error.status === 409) {
          setMessage(
            "This reading conflicts with an earlier submission. Review it before trying again."
          );
        } else {
          setMessage(error.message);
        }
      } else {
        setMessage("Couldn't reach the server. Check your connection and try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (result) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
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
        Record reading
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

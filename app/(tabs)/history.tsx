import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { ReadingHistoryEntry, ReadingState } from "@/lib/api/types";
import { METER_CONDITIONS, REVIEW_LABEL } from "@/lib/readings/submission";
import { useReadingHistory, type ReadingHistoryResult } from "@/lib/history/useHistory";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";

const STATUS_FILTERS: ReadingState[] = ["pending", "held", "approved", "rejected"];

const meterConditionLabel = (value: ReadingHistoryEntry["meter_condition"]) =>
  METER_CONDITIONS.find((condition) => condition.value === value)?.label ?? value;

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      className={`rounded-md border px-3 py-2 ${
        selected ? "border-primary bg-primary" : "border-border bg-card"
      }`}
    >
      <Text className={selected ? "text-primary-foreground" : "text-foreground"}>{label}</Text>
    </Pressable>
  );
}

/**
 * Read-only submitted-reading history with filters and a server-authoritative
 * detail view. The client displays contract values verbatim and computes nothing.
 */
export function HistoryScreen({
  result,
  onOpenImage,
}: {
  result: ReadingHistoryResult;
  onOpenImage?: (readingId: number) => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [periodFilter, setPeriodFilter] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<ReadingState | null>(null);

  const selected = result.readings.find((reading) => reading.reading_id === selectedId) ?? null;

  if (selected) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <ReadingDetail
          reading={selected}
          onBack={() => setSelectedId(null)}
          onOpenImage={onOpenImage}
        />
      </ScrollView>
    );
  }

  const periods = [...new Set(result.readings.map((reading) => reading.billing_period))].sort();
  const filtered = result.readings.filter(
    (reading) =>
      (!periodFilter || reading.billing_period === periodFilter) &&
      (!statusFilter || reading.status === statusFilter)
  );
  const filtersActive = periodFilter !== null || statusFilter !== null;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
      <Text variant="h1" className="text-left text-foreground">
        History
      </Text>

      {result.status === "loading" ? (
        <View className="items-center gap-2 py-8">
          <ActivityIndicator accessibilityLabel="Loading reading history" />
          <Text className="text-muted">Loading your readings{"\u2026"}</Text>
        </View>
      ) : result.status === "error" ? (
        <View className="items-center gap-3 py-8">
          <Text accessibilityRole="alert" className="text-center text-destructive">
            {result.error ?? "Couldn't load reading history."}
          </Text>
          <Button accessibilityLabel="Try again" onPress={result.refresh}>
            <Text>Try again</Text>
          </Button>
        </View>
      ) : result.readings.length === 0 ? (
        <View className="items-center gap-2 py-8">
          <Text className="text-center text-foreground">No readings yet.</Text>
          <Text className="text-center text-sm text-muted">
            Submitted readings appear here after they reach the server.
          </Text>
        </View>
      ) : (
        <>
          <View className="gap-2">
            <Text className="text-sm font-medium text-foreground">Billing period</Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label="All periods"
                selected={periodFilter === null}
                onPress={() => setPeriodFilter(null)}
              />
              {periods.map((period) => (
                <Chip
                  key={period}
                  label={period}
                  selected={periodFilter === period}
                  onPress={() => setPeriodFilter(period)}
                />
              ))}
            </View>
            <Text className="text-sm font-medium text-foreground">Review status</Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                label="All statuses"
                selected={statusFilter === null}
                onPress={() => setStatusFilter(null)}
              />
              {STATUS_FILTERS.map((status) => (
                <Chip
                  key={status}
                  label={REVIEW_LABEL[status]}
                  selected={statusFilter === status}
                  onPress={() => setStatusFilter(status)}
                />
              ))}
            </View>
          </View>

          {filtered.length === 0 ? (
            <View className="items-center gap-2 py-8">
              <Text className="text-center text-foreground">No readings match these filters.</Text>
              <Button accessibilityLabel="Clear filters" onPress={() => {
                setPeriodFilter(null);
                setStatusFilter(null);
              }}>
                <Text>Clear filters</Text>
              </Button>
            </View>
          ) : (
            <View className="gap-2">
              {filtered.map((reading) => (
                <Pressable
                  key={reading.reading_id}
                  accessibilityLabel={`Reading ${reading.account_number} ${reading.billing_period} ${reading.reading_date}`}
                  accessibilityRole="button"
                  onPress={() => setSelectedId(reading.reading_id)}
                  className="gap-1 rounded-md border border-border bg-card p-3 active:bg-accent"
                >
                  <Text className="font-semibold text-foreground">
                    {reading.account_number} {"\u00B7"} Meter {reading.meter_serial_number}
                  </Text>
                  <Text className="text-sm text-muted">
                    Period {reading.billing_period} {"\u00B7"} Reading date {reading.reading_date}
                  </Text>
                  <Text className="text-sm text-foreground">
                    {REVIEW_LABEL[reading.status]} {"\u00B7"} Consumption {reading.consumption}
                  </Text>
                  {reading.has_image ? (
                    <Text className="text-sm text-muted">Meter photo attached</Text>
                  ) : null}
                </Pressable>
              ))}
            </View>
          )}
          {filtersActive && filtered.length > 0 ? (
            <Text className="text-sm text-muted">
              Showing {filtered.length} of {result.readings.length} readings.
            </Text>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

/** Everything the read-only contract exposes, shown verbatim from the server. */
function ReadingDetail({
  reading,
  onBack,
  onOpenImage,
}: {
  reading: ReadingHistoryEntry;
  onBack: () => void;
  onOpenImage?: (readingId: number) => void;
}) {
  return (
    <View className="gap-2">
      <Button variant="ghost" onPress={onBack} className="self-start">
        <Text>{"\u2190"} History</Text>
      </Button>
      <Text variant="h2" className="text-foreground">
        {reading.account_number} {"\u00B7"} Meter {reading.meter_serial_number}
      </Text>
      <Text className="text-sm text-muted">
        Period {reading.billing_period} {"\u00B7"} Reading date {reading.reading_date}
      </Text>
      <Text className="text-base text-foreground">
        Review status: {REVIEW_LABEL[reading.status]}
      </Text>
      {reading.status === "rejected" ? (
        <View className="gap-1 rounded-md border border-destructive bg-card p-3">
          <Text className="text-sm font-medium text-destructive">Supervisor reason</Text>
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {reading.rejection_reason || "No reason was provided."}
          </Text>
        </View>
      ) : null}
      <View className="gap-1 rounded-md border border-border bg-card p-3">
        <Text className="text-base text-foreground">Previous reading: {reading.previous_reading}</Text>
        <Text className="text-base text-foreground">Current reading: {reading.current_reading}</Text>
        <Text className="text-base text-foreground">Consumption: {reading.consumption}</Text>
        <Text className="text-base text-foreground">
          Meter condition: {meterConditionLabel(reading.meter_condition)}
        </Text>
        <Text className="text-base text-foreground">
          {reading.is_abnormal
            ? "The server flagged this consumption as abnormal."
            : "Not flagged abnormal by the server."}
        </Text>
        <Text className="text-base text-foreground">
          Billable: {reading.is_billable ? "Yes" : "No"}
        </Text>
        <Text className="text-sm text-muted">
          Remarks: {reading.remarks || "(none)"}
        </Text>
      </View>
      <Text className="text-sm text-foreground">
        {reading.has_image ? "Meter photo attached" : "No meter photo"}
      </Text>
      {reading.has_image ? (
        <Button
          accessibilityLabel="View meter photo"
          variant="outline"
          onPress={() => onOpenImage?.(reading.reading_id)}
        >
          <Text>View meter photo</Text>
        </Button>
      ) : null}
      <Text className="text-sm text-muted">Submission ID {reading.client_submission_id}</Text>
      <Text className="text-sm text-muted">Reading ID {reading.reading_id}</Text>
      <Text className="text-sm text-muted">
        All values come from the server — shown as recorded, with no client corrections.
      </Text>
    </View>
  );
}

export default function History() {
  const result = useReadingHistory();
  const router = useRouter();
  const { revision } = useSubmissionSync();
  const { refresh } = result;
  const firstFocus = useRef(false);
  const lastRevision = useRef(revision);

  // Server data is authoritative: reload after returning from submission.
  useFocusEffect(
    useCallback(() => {
      if (!firstFocus.current) {
        firstFocus.current = true;
        return;
      }
      refresh();
    }, [refresh])
  );

  // A confirmed background retry invalidates the displayed history.
  useEffect(() => {
    if (revision === lastRevision.current) return;
    lastRevision.current = revision;
    refresh();
  }, [refresh, revision]);

  return (
    <HistoryScreen
      result={result}
      onOpenImage={(readingId) =>
        router.push({ pathname: "/image", params: { reading_id: String(readingId) } })
      }
    />
  );
}

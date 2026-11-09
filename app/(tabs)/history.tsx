import { useCallback, useEffect, useRef } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { REVIEW_LABEL } from "@/lib/readings/submission";
import { useReadingHistory, type ReadingHistoryResult } from "@/lib/history/useHistory";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";

/** Read-only submitted-reading history; detail and filters land in their own ticket. */
export function HistoryScreen({ result }: { result: ReadingHistoryResult }) {
  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
      <Text variant="h1" className="text-left text-foreground">
        History
      </Text>

      {result.status === "loading" ? (
        <View className="items-center gap-2 py-8">
          <ActivityIndicator accessibilityLabel="Loading reading history" />
          <Text className="text-muted">Loading your readings\u2026</Text>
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
        <View className="gap-2">
          {result.readings.map((reading) => (
            <View
              key={reading.reading_id}
              className="gap-1 rounded-md border border-border bg-card p-3"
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
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

export default function History() {
  const result = useReadingHistory();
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

  return <HistoryScreen result={result} />;
}

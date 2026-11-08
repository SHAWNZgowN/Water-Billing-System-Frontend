import { ScrollView, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { SYNC_STATUS_LABEL } from "@/lib/sync/queue";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";

// Compact queue summary; the full Sync presentation (filters, detail) is issue 09.
export default function Sync() {
  const { records, retryNow } = useSubmissionSync();
  const waiting = records.filter(
    (record) => record.status === "queued" || record.status === "uploading"
  ).length;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
      <Text variant="h1" className="text-left text-foreground">
        Sync
      </Text>
      <Text accessibilityRole="status" className="text-sm text-muted">
        {waiting === 0
          ? records.length === 0
            ? "All saved readings are on the server."
            : "No readings are retrying. Review the items below."
          : `${waiting} reading${waiting === 1 ? "" : "s"} waiting to upload.`}
      </Text>
      {waiting > 0 ? (
        <Button accessibilityLabel="Retry now" onPress={() => void retryNow()}>
          <Text>Retry now</Text>
        </Button>
      ) : null}

      {records.length === 0 ? (
        <View className="items-center gap-2 py-8">
          <Text className="text-center text-foreground">Nothing waiting to sync.</Text>
          <Text className="text-center text-sm text-muted">
            Readings saved while offline appear here until they reach the server.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          {records.map((record) => (
            <View
              key={record.clientSubmissionId}
              className="gap-1 rounded-md border border-border bg-card p-3"
            >
              <Text className="font-semibold text-foreground">
                {record.payload.account_number} {"\u00B7"} {SYNC_STATUS_LABEL[record.status]}
              </Text>
              <Text className="text-sm text-muted">
                Period {record.payload.billing_period} {"\u00B7"} Attempts {record.attempts}
              </Text>
              {record.lastError ? (
                <Text className="text-sm text-muted">Last error: {record.lastError}</Text>
              ) : null}
              {record.status === "conflict" ? (
                <Text className="text-sm text-foreground">
                  Not retried automatically. Review this reading before trying again.
                </Text>
              ) : null}
              {record.status === "needs_attention" ? (
                <Text className="text-sm text-foreground">
                  Needs correction before it can be sent.
                </Text>
              ) : null}
              <Text className="text-sm text-muted">
                Submission ID {record.clientSubmissionId}
              </Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

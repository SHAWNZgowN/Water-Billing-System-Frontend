import { ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { StatusTransition } from "@/components/motion";
import { useAuth } from "@/lib/auth/AuthProvider";
import { isRetryableStatus, SYNC_STATUS_LABEL, type QueuedSubmission } from "@/lib/sync/queue";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";

/** Field language for the last-attempt error, per queue state. */
const ERROR_EXPLANATION: Partial<Record<QueuedSubmission["status"], string>> = {
  conflict:
    "The server already recorded a reading for this meter and period. Ask your supervisor to review it — retrying won't change it.",
  needs_attention:
    "The server rejected this reading before saving it. Check the details and record it again.",
};

/**
 * The submission queue in field language: one card per reading with its plain
 * state, errors explained first with HTTP codes as diagnostics only, Retry Now
 * on retryable entries only, and an always-visible offline indicator.
 */
export function SyncScreen({
  records,
  submitted,
  online,
  offlineNotice = null,
  onRetry,
  onOpenHistory,
}: {
  records: QueuedSubmission[];
  submitted: QueuedSubmission[];
  online: boolean;
  offlineNotice?: string | null;
  onRetry?: (clientSubmissionId: string) => void;
  onOpenHistory?: () => void;
}) {
  const waiting = records.filter((record) => isRetryableStatus(record.status)).length;
  const conflicts = records.filter((record) => record.status === "conflict").length;
  const rejected = records.filter((record) => record.status === "needs_attention").length;

  // The summary guides the field decision: destructive while a conflict blocks a reading,
  // alert (but not destructive) while the server rejected a reading.
  const summary = conflicts
    ? `${conflicts} reading${conflicts === 1 ? "" : "s"} ${
        conflicts === 1 ? "needs" : "need"
      } your attention before syncing.`
    : rejected
      ? `${rejected} reading${rejected === 1 ? " was" : "s were"} rejected by the server. Check the details and record again.`
      : waiting
        ? `${waiting} reading${waiting === 1 ? "" : "s"} waiting to upload.`
        : "All saved readings are on the server.";

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
      <Text variant="h1" className="text-left text-foreground">
        Sync
      </Text>
      <View className="gap-1">
        <Text accessibilityRole={online ? "status" : "alert"} className="text-sm font-medium text-foreground">
          {online ? "Online" : "Offline"}
        </Text>
        <StatusTransition value={summary}>
          <Text
            accessibilityRole={conflicts || rejected ? "alert" : "status"}
            className={`text-sm ${conflicts ? "text-destructive" : "text-muted"}`}
          >
            {summary}
          </Text>
        </StatusTransition>
      </View>

      {offlineNotice ? (
        <View className="rounded-md border border-border bg-card p-3">
          <Text accessibilityRole="status" className="text-sm text-foreground">
            {offlineNotice}
          </Text>
        </View>
      ) : null}

      {records.length === 0 && submitted.length === 0 ? (
        <View className="items-center gap-2 py-8">
          <Text className="text-center text-foreground">Nothing waiting to sync.</Text>
          <Text className="text-center text-sm text-muted">
            Readings saved while offline appear here until they reach the server.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          {submitted.map((record) => (
            <View
              key={record.clientSubmissionId}
              className="gap-1 rounded-md border border-border bg-card p-3"
            >
              <Text className="font-semibold text-foreground">
                {record.payload.account_number} {"\u00B7"} Submitted
              </Text>
              <Text className="text-sm text-muted">
                Period {record.payload.billing_period} {"\u00B7"} Saved on the server
              </Text>
              {record.payload.image_uri ? (
                <Text className="text-sm text-muted">Meter photo attached</Text>
              ) : null}
            </View>
          ))}
          {submitted.length > 0 && onOpenHistory ? (
            <Button accessibilityLabel="View submitted readings in History" onPress={onOpenHistory}>
              <Text>View in History</Text>
            </Button>
          ) : null}

          {records.map((record) => (
            <View
              key={record.clientSubmissionId}
              className="gap-1 rounded-md border border-border bg-card p-3"
            >
              <StatusTransition value={record.status}>
                <Text className="font-semibold text-foreground">
                  {record.payload.account_number} {"\u00B7"} {SYNC_STATUS_LABEL[record.status]}
                </Text>
              </StatusTransition>
              <Text className="text-sm text-muted">
                Period {record.payload.billing_period} {"\u00B7"} Attempts {record.attempts}
              </Text>
              {record.payload.image_uri ? (
                <Text className="text-sm text-muted">Meter photo attached</Text>
              ) : null}
              {isRetryableStatus(record.status) && record.payload.image_uri ? (
                <Text className="text-sm text-muted">
                  Retrying keeps your saved photo until the server accepts the reading.
                </Text>
              ) : null}
              {record.lastError ? (
                <View className="gap-0.5">
                  {ERROR_EXPLANATION[record.status] ? (
                    <Text className="text-sm text-foreground">
                      {ERROR_EXPLANATION[record.status]}
                    </Text>
                  ) : null}
                  <Text className="text-sm text-muted">
                    Diagnostics
                    {record.lastErrorStatus ? ` \u00B7 HTTP ${record.lastErrorStatus}` : ""}:{" "}
                    {record.lastError}
                  </Text>
                </View>
              ) : null}
              {record.status === "conflict" ? (
                <Text className="text-sm text-muted">
                  No retry or overwrite. This entry stays until it is resolved.
                </Text>
              ) : null}
              {isRetryableStatus(record.status) && onRetry ? (
                <Button
                  accessibilityLabel={`Retry now ${record.payload.account_number}`}
                  variant="outline"
                  className="self-start"
                  onPress={() => onRetry(record.clientSubmissionId)}
                >
                  <Text>Retry now</Text>
                </Button>
              ) : null}
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

export default function Sync() {
  const { offlineNotice } = useAuth();
  const { records, submitted, online, retryNow } = useSubmissionSync();
  const router = useRouter();

  return (
    <SyncScreen
      records={records}
      submitted={submitted}
      online={online}
      offlineNotice={offlineNotice}
      onRetry={(clientSubmissionId) => void retryNow(clientSubmissionId)}
      onOpenHistory={() => router.navigate("/history")}
    />
  );
}

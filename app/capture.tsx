import { useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { CaptureScreen } from "@/components/readings/CaptureScreen";
import type { ReadingSubmission, WorklistAssignment, WorklistStop } from "@/lib/api/types";
import { queuedForStop, type QueuedSubmission } from "@/lib/sync/queue";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";
import { useWorklist } from "@/lib/worklist/useWorklist";

/** Resolve a capture stop and any correctable needs-attention draft from IDs alone. */
export function resolveCaptureTarget(
  assignments: WorklistAssignment[],
  records: QueuedSubmission[],
  params: { assignment_id?: string | string[]; route_stop_id?: string | string[] }
): { assignment: WorklistAssignment; stop: WorklistStop; draft?: ReadingSubmission } | null {
  const assignmentId = parsePositiveInt(params.assignment_id);
  const routeStopId = parsePositiveInt(params.route_stop_id);
  if (assignmentId == null || routeStopId == null) return null;

  const assignment = assignments.find((item) => item.assignment_id === assignmentId);
  if (!assignment) return null;

  const stop = assignment.stops.find((item) => item.route_stop_id === routeStopId);
  if (!stop) return null;

  const queued = queuedForStop(records, stop.account_number, assignment.billing_period);
  const draft = queued?.status === "needs_attention" ? queued.payload : undefined;
  return { assignment, stop, draft };
}

// Full-screen capture route outside the tab bar; resolves stop and draft by IDs.
export default function Capture() {
  const router = useRouter();
  const { save, records } = useSubmissionSync();
  const worklist = useWorklist();
  const params = useLocalSearchParams<{
    assignment_id?: string;
    route_stop_id?: string;
  }>();
  const target = resolveCaptureTarget(worklist.assignments, records, params);

  if (!target && worklist.status === "loading") {
    return (
      <View className="flex-1 items-center justify-center gap-2 bg-background p-4">
        <ActivityIndicator accessibilityLabel="Loading stop" />
        <Text className="text-muted">Loading stop{"\u2026"}</Text>
      </View>
    );
  }

  if (!target) {
    return (
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <Text accessibilityRole="alert" className="text-base text-destructive">
          This stop could not be opened. Go back and choose it again.
        </Text>
        <Button accessibilityLabel="Back to stops" variant="outline" onPress={() => router.back()}>
          <Text>Back to stops</Text>
        </Button>
      </ScrollView>
    );
  }

  return (
    <CaptureScreen
      stop={target.stop}
      billingPeriod={target.assignment.billing_period}
      draft={target.draft}
      sync={{ save }}
      onDone={() => router.back()}
    />
  );
}

function parsePositiveInt(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { PressScale, Stagger, StatusTransition } from "@/components/motion";
import { useAuth } from "@/lib/auth/AuthProvider";
import type { ReadingSubmission, WorklistAssignment, WorklistStop } from "@/lib/api/types";
import { REVIEW_LABEL, stopLockReason } from "@/lib/readings/submission";
import { SYNC_STATUS_LABEL, queuedForStop, type QueuedSubmission } from "@/lib/sync/queue";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";
import { useWorklist, type WorklistResult } from "@/lib/worklist/useWorklist";

function formatFetched(epochMs: number) {
  return new Date(epochMs).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Assignment list -> ordered stop list -> stop reading state. Queued readings
// saved on this device are shown on their stop until the server confirms them.
export function WorkScreen({
  result,
  queued = [],
  onSignOut,
  onOpenCapture,
  onOpenImage,
}: {
  result: WorklistResult;
  queued?: QueuedSubmission[];
  onSignOut?: () => void;
  onOpenCapture?: (
    assignment: WorklistAssignment,
    stop: WorklistStop,
    draft?: ReadingSubmission
  ) => void;
  onOpenImage?: (readingId: number) => void;
}) {
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<number | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<number | null>(null);
  // The stagger container is keyed by the list identity: it plays on first
  // entry and on a genuinely new list, while a background refresh that returns
  // the same list keeps the container mounted and never replays.
  const listSignature =
    result.status === "ready"
      ? result.assignments.map((item) => `${item.assignment_id}:${item.billing_period}`).join("|")
      : "";
  const selectedAssignment =
    result.assignments.find((item) => item.assignment_id === selectedAssignmentId) ?? null;
  const selectedStop =
    selectedAssignment?.stops.find((stop) => stop.route_stop_id === selectedStopId) ?? null;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
      <View className="gap-1">
        <Text variant="h1" className="text-left text-foreground">
          Work
        </Text>
        <View className="flex-row items-center gap-2">
          <Text accessibilityRole="status" className="text-sm text-muted">
            {result.online ? "Online" : "Offline"}
          </Text>
          {result.stale ? (
            <Text className="text-sm font-medium text-foreground">
              {"\u00B7"} Showing saved work
              {result.fetchedAt ? ` from ${formatFetched(result.fetchedAt)}` : ""}
            </Text>
          ) : null}
        </View>
      </View>

      {result.status === "loading" ? (
        <View className="items-center gap-2 py-8">
          <ActivityIndicator accessibilityLabel="Loading your work" />
          <Text className="text-muted">Loading your work\u2026</Text>
        </View>
      ) : result.status === "error" ? (
        <View className="items-center gap-3 py-8">
          <Text accessibilityRole="alert" className="text-center text-destructive">
            {result.error ?? "Couldn't load your work."}
          </Text>
          <Button accessibilityLabel="Try again" onPress={result.refresh}>
            <Text>Try again</Text>
          </Button>
        </View>
      ) : selectedStop ? (
        <StopDetail
          assignment={selectedAssignment!}
          stop={selectedStop}
          queued={queuedForStop(
            queued,
            selectedStop.account_number,
            selectedAssignment!.billing_period
          )}
          onBack={() => setSelectedStopId(null)}
          onOpenCapture={onOpenCapture}
          onOpenImage={onOpenImage}
        />
      ) : selectedAssignment ? (
        <StopList
          assignment={selectedAssignment}
          queued={queued}
          onBack={() => setSelectedAssignmentId(null)}
          onOpenStop={(stopId) => setSelectedStopId(stopId)}
        />
      ) : result.assignments.length === 0 ? (
        <View className="items-center gap-2 py-8">
          <Text className="text-center text-foreground">No assignments for this period.</Text>
          <Text className="text-center text-sm text-muted">
            You have no assigned routes right now. Your work will appear here when one is
            assigned.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          <Stagger key={listSignature}>
            {result.assignments.map((assignment) => (
              <PressScale
                key={assignment.assignment_id}
                accessibilityLabel={`Assignment ${assignment.route_name} ${assignment.route_code} ${assignment.billing_period}`}
                accessibilityRole="button"
                onPress={() => setSelectedAssignmentId(assignment.assignment_id)}
                className="gap-1 rounded-md border border-border bg-card p-3 active:bg-accent"
              >
                <Text className="text-lg font-semibold text-foreground">{assignment.route_name}</Text>
                <Text className="text-sm text-muted">
                  {assignment.route_code} {"\u00B7"} Period {assignment.billing_period} {"\u00B7"}{" "}
                  {assignment.status}
                </Text>
                <Text className="text-sm text-foreground">
                  Total {assignment.total_stops} {"\u00B7"} Completed {assignment.completed_stops}{" "}
                  {"\u00B7"} Remaining {assignment.remaining_stops}
                </Text>
              </PressScale>
            ))}
          </Stagger>
        </View>
      )}

      {onSignOut ? (
        <View className="items-center pt-2">
          <Button variant="outline" onPress={onSignOut}>
            <Text>Log out</Text>
          </Button>
        </View>
      ) : null}
    </ScrollView>
  );
}

function StopList({
  assignment,
  queued,
  onBack,
  onOpenStop,
}: {
  assignment: WorklistAssignment;
  queued: QueuedSubmission[];
  onBack: () => void;
  onOpenStop: (stopId: number) => void;
}) {
  return (
    <View className="gap-2">
      <Button variant="ghost" onPress={onBack} className="self-start">
        <Text>{"\u2190"} Assignments</Text>
      </Button>
      <Text className="text-lg font-semibold text-foreground">{assignment.route_name}</Text>
      <Text className="text-sm text-muted">
        {assignment.route_code} {"\u00B7"} Period {assignment.billing_period} {"\u00B7"}{" "}
        {assignment.status}
      </Text>
      <Text className="text-sm text-foreground">
        Total {assignment.total_stops} {"\u00B7"} Completed {assignment.completed_stops} {"\u00B7"}{" "}
        Remaining {assignment.remaining_stops}
      </Text>
      {assignment.stops.map((stop) => (
        <PressScale
          key={stop.route_stop_id}
          accessibilityLabel={`Stop ${stop.sequence}: ${stop.account_number} ${stop.customer_name}`}
          accessibilityRole="button"
          onPress={() => onOpenStop(stop.route_stop_id)}
          className="gap-0.5 rounded-md border border-border bg-card p-3 active:bg-accent"
        >
          <StopSummary
            stop={stop}
            queued={queuedForStop(queued, stop.account_number, assignment.billing_period)}
          />
        </PressScale>
      ))}
    </View>
  );
}

function StopSummary({ stop, queued }: { stop: WorklistStop; queued: QueuedSubmission | null }) {
  return (
    <>
      <Text className="font-semibold text-foreground">
        #{stop.sequence} {stop.account_number} {"\u00B7"} {stop.customer_name}
      </Text>
      <Text className="text-sm text-muted">
        {stop.address}, {stop.barangay}
      </Text>
      <Text className="text-sm text-muted">
        {stop.account_status} {"\u00B7"} Meter {stop.meter_serial_number} {"\u00B7"}{" "}
        {stop.meter_is_active ? "active" : "inactive"}
      </Text>
      <Text className="text-sm text-foreground">
        {REVIEW_LABEL[stop.reading_state]}
        {stop.is_writable ? "" : " \u00B7 Not writable"}
      </Text>
      {queued ? (
        <StatusTransition value={queued.status}>
          <Text className="text-sm font-medium text-foreground">
            Saved on this device {"\u00B7"} {SYNC_STATUS_LABEL[queued.status]}
          </Text>
        </StatusTransition>
      ) : null}
    </>
  );
}

function StopDetail({
  assignment,
  stop,
  queued,
  onBack,
  onOpenCapture,
  onOpenImage,
}: {
  assignment: WorklistAssignment;
  stop: WorklistStop;
  queued: QueuedSubmission | null;
  onBack: () => void;
  onOpenCapture?: (
    assignment: WorklistAssignment,
    stop: WorklistStop,
    draft?: ReadingSubmission
  ) => void;
  onOpenImage?: (readingId: number) => void;
}) {
  const readingId = stop.reading_id;
  // A needs-attention draft is correctable: the reader reopens capture on it.
  const needsAttention = queued?.status === "needs_attention";

  return (
    <View className="gap-2">
      <Button variant="ghost" onPress={onBack} className="self-start">
        <Text>{"\u2190"} Stops</Text>
      </Button>
      <Text className="text-sm text-muted">
        {assignment.route_name} {"\u00B7"} Period {assignment.billing_period}
      </Text>
      <Text className="text-lg font-semibold text-foreground">
        #{stop.sequence} {stop.account_number} {"\u00B7"} {stop.customer_name}
      </Text>
      <Text className="text-sm text-muted">
        {stop.address}, {stop.barangay}
      </Text>
      <Text className="text-sm text-muted">
        Account {stop.account_status} {"\u00B7"} Meter {stop.meter_serial_number} {"\u00B7"}{" "}
        {stop.meter_is_active ? "active" : "inactive"}
      </Text>
      <Text className="text-base text-foreground">Previous reading: {stop.previous_reading}</Text>
      <Text className="text-base text-foreground">
        {stop.current_reading ? `Current reading: ${stop.current_reading}` : "No reading yet for this period"}
      </Text>
      <Text className="text-base text-foreground">
        Review status: {REVIEW_LABEL[stop.reading_state]}
      </Text>
      {stop.has_image && readingId != null ? (
        <Button
          accessibilityLabel="View meter photo"
          variant="outline"
          onPress={() => onOpenImage?.(readingId)}
        >
          <Text>View meter photo</Text>
        </Button>
      ) : null}
      {queued ? (
        <View className="gap-1 rounded-md border border-border bg-card p-3">
          <StatusTransition value={queued.status}>
            <Text className="text-sm font-medium text-foreground">
              Saved on this device {"\u00B7"} {SYNC_STATUS_LABEL[queued.status]}
            </Text>
          </StatusTransition>
          <Text className="text-sm text-muted">Attempts: {queued.attempts}</Text>
          {queued.lastError ? (
            <Text className="text-sm text-muted">Last error: {queued.lastError}</Text>
          ) : null}
          <Text className="text-sm text-muted">Submission ID {queued.clientSubmissionId}</Text>
        </View>
      ) : null}
      <Text className="text-sm text-muted">
        {stop.is_writable
          ? needsAttention
            ? "The server rejected this reading. Check the details and save a corrected reading."
            : "Ready to record."
          : `Not writable for this period. ${stopLockReason(stop)}`}
      </Text>
      {stop.is_writable && (!queued || needsAttention) ? (
        <Button
          accessibilityLabel={needsAttention ? "Fix reading" : "Record reading"}
          onPress={() =>
            onOpenCapture?.(assignment, stop, needsAttention ? queued.payload : undefined)
          }
        >
          <Text>{needsAttention ? "Fix reading" : "Record reading"}</Text>
        </Button>
      ) : null}
    </View>
  );
}

// Assignment list -> stop list -> stop detail -> full-screen capture route.
export default function Work() {
  const { signOut } = useAuth();
  const { records, revision } = useSubmissionSync();
  const router = useRouter();
  const result = useWorklist();
  const { refresh } = result;
  const firstFocus = useRef(false);
  const lastRevision = useRef(revision);

  // Server data is authoritative: refresh after returning from capture.
  useFocusEffect(
    useCallback(() => {
      if (!firstFocus.current) {
        firstFocus.current = true;
        return;
      }
      refresh();
    }, [refresh])
  );

  // A confirmed background retry invalidates the displayed worklist.
  useEffect(() => {
    if (revision === lastRevision.current) return;
    lastRevision.current = revision;
    refresh();
  }, [refresh, revision]);

  return (
    <WorkScreen
      result={result}
      queued={records}
      onSignOut={signOut}
      onOpenCapture={(assignment, stop, draft) =>
        router.push({
          pathname: "/capture",
          params: {
            stop: JSON.stringify(stop),
            billing_period: assignment.billing_period,
            ...(draft ? { draft: JSON.stringify(draft) } : {}),
          },
        })
      }
      onOpenImage={(readingId) =>
        router.push({ pathname: "/image", params: { reading_id: String(readingId) } })
      }
    />
  );
}

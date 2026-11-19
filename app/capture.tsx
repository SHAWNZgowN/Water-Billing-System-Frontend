import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { CaptureScreen } from "@/components/readings/CaptureScreen";
import type { ReadingSubmission, WorklistStop } from "@/lib/api/types";
import { useSubmissionSync } from "@/lib/sync/SyncProvider";

// Full-screen capture route outside the tab bar; the stop arrives as route state.
export default function Capture() {
  const router = useRouter();
  const { save } = useSubmissionSync();
  const params = useLocalSearchParams<{
    stop?: string;
    billing_period?: string;
    draft?: string;
  }>();
  const stop = parseStop(params.stop);
  const draft = parseDraft(params.draft);

  if (!stop || !params.billing_period) {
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
      stop={stop}
      billingPeriod={params.billing_period}
      draft={draft ?? undefined}
      sync={{ save }}
      onDone={() => router.back()}
    />
  );
}

function parseStop(raw: string | undefined): WorklistStop | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as WorklistStop;
    return typeof parsed?.route_stop_id === "number" ? parsed : null;
  } catch {
    return null;
  }
}

/** A needs-attention draft arrives as JSON so capture can be reopened pre-filled. */
function parseDraft(raw: string | undefined): ReadingSubmission | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ReadingSubmission;
    return parsed && typeof parsed.client_submission_id === "string" ? parsed : null;
  } catch {
    return null;
  }
}

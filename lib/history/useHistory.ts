import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient, type ApiClient } from "@/lib/api/client";
import type { ReadingHistoryEntry } from "@/lib/api/types";
import { READINGS_QUERY_KEY, useOptionalSubmissionSync } from "@/lib/sync/SyncProvider";

export type ReadingHistoryResult = {
  status: "loading" | "ready" | "error";
  readings: ReadingHistoryEntry[];
  error: string | null;
  refresh(): void;
};

const ERROR_MESSAGE = "Couldn't load reading history. Check your connection and try again.";

/** Read-only submitted-reading history for the signed-in reader. */
export function useReadingHistory(
  client?: Pick<ApiClient, "listReadings">
): ReadingHistoryResult {
  const sync = useOptionalSubmissionSync();
  const activeClient = client ?? sync?.client ?? apiClient;

  const query = useQuery({
    queryKey: READINGS_QUERY_KEY,
    queryFn: () => activeClient.listReadings(),
  });

  const { refetch } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    status: query.isPending ? "loading" : query.isError ? "error" : "ready",
    readings: query.data ?? [],
    error: query.isError ? ERROR_MESSAGE : null,
    refresh,
  };
}

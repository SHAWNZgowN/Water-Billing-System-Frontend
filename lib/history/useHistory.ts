import { useQuery } from "@tanstack/react-query";
import { apiClient, type ApiClient } from "@/lib/api/client";
import type { ReadingHistoryEntry } from "@/lib/api/types";

export type ReadingHistoryResult = {
  status: "loading" | "ready" | "error";
  readings: ReadingHistoryEntry[];
  error: string | null;
  refresh(): void;
};

const ERROR_MESSAGE = "Couldn't load reading history. Check your connection and try again.";

/** Read-only submitted-reading history for the signed-in reader. */
export function useReadingHistory(
  client: Pick<ApiClient, "listReadings"> = apiClient
): ReadingHistoryResult {
  const query = useQuery({
    queryKey: ["readings"],
    queryFn: () => client.listReadings(),
  });

  return {
    status: query.isPending ? "loading" : query.isError ? "error" : "ready",
    readings: query.data ?? [],
    error: query.isError ? ERROR_MESSAGE : null,
    refresh: () => void query.refetch(),
  };
}

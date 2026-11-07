import { useCallback, useEffect, useState } from "react";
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
  const [nonce, setNonce] = useState(0);
  const [status, setStatus] = useState<ReadingHistoryResult["status"]>("loading");
  const [readings, setReadings] = useState<ReadingHistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setStatus("loading");
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    client
      .listReadings()
      .then((data) => {
        if (!active) return;
        setReadings(data);
        setError(null);
        setStatus("ready");
      })
      .catch(() => {
        if (!active) return;
        setError(ERROR_MESSAGE);
        setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [client, nonce]);

  return { status, readings, error, refresh };
}

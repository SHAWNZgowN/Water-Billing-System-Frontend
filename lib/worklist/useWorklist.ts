import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, apiClient, type ApiClient as ApiClientType } from "@/lib/api/client";
import type { WorklistAssignment } from "@/lib/api/types";
import { useOptionalSubmissionSync, WORKLIST_QUERY_KEY } from "@/lib/sync/SyncProvider";
import { fileWorklistCache, type WorklistCache } from "@/lib/worklist/cache";

export type WorklistResult = {
  status: "loading" | "ready" | "error";
  /** Fresh server data, or the cached list when offline/stale. */
  assignments: WorklistAssignment[];
  /** True when rendering the durably cached list because the server was unreachable. */
  stale: boolean;
  /** Live device connectivity when inside SubmissionSyncProvider, else fetch reachability. */
  online: boolean;
  /** When the displayed data was fetched (epoch ms); null if never fetched. */
  fetchedAt: number | null;
  error: string | null;
  refresh(): void;
};

/**
 * Query payload: excludes fresh fetch timestamps so identical refetches keep
 * structural equality and never re-trigger focus or render loops.
 */
type WorklistData = {
  assignments: WorklistAssignment[];
  stale: boolean;
  cachedFetchedAt: number | null;
};

const OFFLINE_MESSAGE = "You're offline. Saved work is shown when available.";
const ERROR_MESSAGE = "Couldn't load your work. Check your connection and try again.";

/**
 * Worklist loading behind the data/sync seam: network first, durable cache
 * fallback when unreachable. Server data is authoritative; the cache only
 * preserves the last fetched list for offline display with a stale marker.
 */
export function useWorklist(
  client?: ApiClientType,
  cache?: WorklistCache
): WorklistResult {
  const sync = useOptionalSubmissionSync();
  const activeClient = client ?? sync?.client ?? apiClient;
  const activeCache = cache ?? sync?.worklistCache ?? fileWorklistCache;

  const query = useQuery({
    queryKey: WORKLIST_QUERY_KEY,
    queryFn: async (): Promise<WorklistData> => {
      try {
        const assignments = await activeClient.listWorklist();
        const fetchedAt = Date.now();
        // Best-effort: a cache write failure must not fail a successful fetch.
        await activeCache.save(assignments, fetchedAt).catch(() => {});
        return { assignments, stale: false, cachedFetchedAt: null };
      } catch (cause) {
        // HTTP failures (auth, validation, server) surface as errors; only an
        // unreachable server falls back to the cached list.
        if (!(cause instanceof ApiError)) {
          const cached = await activeCache.load().catch(() => null);
          if (cached) {
            return {
              assignments: cached.assignments,
              stale: true,
              cachedFetchedAt: cached.fetchedAt,
            };
          }
        }
        throw cause;
      }
    },
  });

  const { refetch } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  const apiError = query.error instanceof ApiError;
  const online =
    sync !== null
      ? sync.online
      : query.data
        ? !query.data.stale
        : query.isError
          ? apiError
          : true;

  return {
    status: query.isPending ? "loading" : query.isError ? "error" : "ready",
    assignments: query.data?.assignments ?? [],
    stale: query.data?.stale ?? false,
    online,
    fetchedAt: query.data
      ? query.data.stale
        ? query.data.cachedFetchedAt
        : query.dataUpdatedAt || null
      : null,
    error: query.isError ? (apiError ? ERROR_MESSAGE : OFFLINE_MESSAGE) : null,
    refresh,
  };
}

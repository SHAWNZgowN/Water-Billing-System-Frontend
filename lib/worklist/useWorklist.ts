import { useQuery } from "@tanstack/react-query";
import { ApiError, apiClient, type ApiClient as ApiClientType } from "@/lib/api/client";
import type { WorklistAssignment } from "@/lib/api/types";
import { fileWorklistCache, type WorklistCache } from "@/lib/worklist/cache";

export type WorklistResult = {
  status: "loading" | "ready" | "error";
  /** Fresh server data, or the cached list when offline/stale. */
  assignments: WorklistAssignment[];
  /** True when rendering the durably cached list because the server was unreachable. */
  stale: boolean;
  /** Connectivity signal: false only after a failed fetch. */
  online: boolean;
  /** When the displayed data was fetched (epoch ms); null if never fetched. */
  fetchedAt: number | null;
  error: string | null;
  refresh(): void;
};

/** Query payload: the displayed list plus how it was obtained. */
type WorklistData = {
  assignments: WorklistAssignment[];
  stale: boolean;
  online: boolean;
  fetchedAt: number;
};

const OFFLINE_MESSAGE = "You're offline. Saved work is shown when available.";
const ERROR_MESSAGE = "Couldn't load your work. Check your connection and try again.";

/**
 * Worklist loading behind the data/sync seam: network first, durable cache
 * fallback when unreachable. Server data is authoritative; the cache only
 * preserves the last fetched list for offline display with a stale marker.
 */
export function useWorklist(
  client: ApiClientType = apiClient,
  cache: WorklistCache = fileWorklistCache
): WorklistResult {
  const query = useQuery({
    queryKey: ["worklist"],
    queryFn: async (): Promise<WorklistData> => {
      try {
        const assignments = await client.listWorklist();
        const fetchedAt = Date.now();
        // Best-effort: a cache write failure must not fail a successful fetch.
        await cache.save(assignments, fetchedAt).catch(() => {});
        return { assignments, stale: false, online: true, fetchedAt };
      } catch (cause) {
        // HTTP failures (auth, validation, server) surface as errors; only an
        // unreachable server falls back to the cached list.
        if (!(cause instanceof ApiError)) {
          const cached = await cache.load().catch(() => null);
          if (cached) {
            return {
              assignments: cached.assignments,
              stale: true,
              online: false,
              fetchedAt: cached.fetchedAt,
            };
          }
        }
        throw cause;
      }
    },
  });

  const apiError = query.error instanceof ApiError;

  return {
    status: query.isPending ? "loading" : query.isError ? "error" : "ready",
    assignments: query.data?.assignments ?? [],
    stale: query.data?.stale ?? false,
    online: query.data?.online ?? (query.isError ? apiError : true),
    fetchedAt: query.data?.fetchedAt ?? null,
    error: query.isError ? (apiError ? ERROR_MESSAGE : OFFLINE_MESSAGE) : null,
    refresh: () => void query.refetch(),
  };
}

import { useCallback, useEffect, useState } from "react";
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
  const [nonce, setNonce] = useState(0);
  const [status, setStatus] = useState<WorklistResult["status"]>("loading");
  const [assignments, setAssignments] = useState<WorklistAssignment[]>([]);
  const [stale, setStale] = useState(false);
  const [online, setOnline] = useState(true);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    // The current list stays visible during a background refresh; "loading"
    // is reserved for the first load so refreshes never blank the screen.
    setNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    client
      .listWorklist()
      .then(async (data) => {
        if (!active) return;
        const now = Date.now();
        // Best-effort: a cache write failure must not fail a successful fetch.
        await cache.save(data, now).catch(() => {});
        if (!active) return;
        setAssignments(data);
        setFetchedAt(now);
        setStale(false);
        setOnline(true);
        setError(null);
        setStatus("ready");
      })
      .catch(async (cause) => {
        if (!active) return;
        // HTTP failures (auth, validation, server) surface as errors; only an
        // unreachable server falls back to the cached list.
        if (cause instanceof ApiError) {
          setOnline(true);
          setError(ERROR_MESSAGE);
          setStatus("error");
          return;
        }
        setOnline(false);
        const cached = await cache.load().catch(() => null);
        if (!active) return;
        if (cached) {
          setAssignments(cached.assignments);
          setFetchedAt(cached.fetchedAt);
          setStale(true);
          setError(null);
          setStatus("ready");
        } else {
          setError(OFFLINE_MESSAGE);
          setStatus("error");
        }
      });
    return () => {
      active = false;
    };
  }, [cache, client, nonce]);

  return { status, assignments, stale, online, fetchedAt, error, refresh };
}

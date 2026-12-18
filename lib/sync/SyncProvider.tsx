import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { QueryClientContext } from "@tanstack/react-query";
import { useFocusEffect } from "expo-router";
import { apiClient, type ApiClient } from "@/lib/api/client";
import type { ReadingSubmission } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { durablePhotoStore, type PhotoStore } from "@/lib/readings/photo";
import { SubmissionCoordinator, type SubmissionOutcome } from "@/lib/sync/coordinator";
import type { QueuedSubmission, SubmissionQueue } from "@/lib/sync/queue";
import { sqliteSubmissionQueue } from "@/lib/sync/sqliteQueue";
import { fileWorklistCache, type WorklistCache } from "@/lib/worklist/cache";

export const WORKLIST_QUERY_KEY = ["worklist"] as const;
export const READINGS_QUERY_KEY = ["readings"] as const;

type NetInfoAdapter = Pick<typeof NetInfo, "fetch" | "addEventListener">;

export type SubmissionSyncProviderProps = React.PropsWithChildren<{
  client?: ApiClient;
  queue?: SubmissionQueue;
  worklistCache?: WorklistCache;
  photoStore?: Pick<PhotoStore, "remove">;
  netInfo?: NetInfoAdapter;
}>;

type SubmissionSyncValue = {
  /** Durable queue currently on this device, oldest first. */
  records: QueuedSubmission[];
  /** Confirmations received this session, newest first; the queue row is already cleared. */
  submitted: QueuedSubmission[];
  /** Device connectivity, so screens can show an always-visible offline indicator. */
  online: boolean;
  /** Shared API client and worklist cache behind the server-data seam. */
  client: ApiClient;
  worklistCache: WorklistCache;
  save(payload: ReadingSubmission): Promise<SubmissionOutcome>;
  retryNow(clientSubmissionId?: string): Promise<void>;
};

const SubmissionSyncContext = createContext<SubmissionSyncValue | null>(null);

/**
 * App-level server-data sync and connectivity boundary: owns the durable queue,
 * live NetInfo connectivity, query invalidation on confirmed submissions, and
 * retries on launch, resume, and connectivity regain.
 */
export function SubmissionSyncProvider({
  children,
  client = apiClient,
  queue = sqliteSubmissionQueue,
  worklistCache = fileWorklistCache,
  photoStore = durablePhotoStore,
  netInfo = NetInfo,
}: SubmissionSyncProviderProps) {
  const { status, userId, registerSyncCleanup } = useAuth();
  const queryClient = useContext(QueryClientContext);
  const statusRef = useRef(status);

  const [records, setRecords] = useState<QueuedSubmission[]>([]);
  const [submitted, setSubmitted] = useState<QueuedSubmission[]>([]);
  const [online, setOnline] = useState(true);
  const onlineRef = useRef(true);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const coordinator = useMemo(
    () =>
      new SubmissionCoordinator({
        queue,
        submit: (payload) => client.submitReading(payload),
        getOwnerId: () => client.getSessionUserId(),
        isOnline: () => onlineRef.current,
        // The queued photo outlives every retry; delete it only on success.
        deleteImage: (payload) =>
          payload.image_uri ? photoStore.remove(payload.image_uri) : undefined,
        onSubmitted: (_response, record) => {
          setSubmitted((previous) => [record, ...previous].slice(0, 20));
          void queryClient?.invalidateQueries({ queryKey: WORKLIST_QUERY_KEY });
          void queryClient?.invalidateQueries({ queryKey: READINGS_QUERY_KEY });
        },
      }),
    [client, photoStore, queryClient, queue]
  );

  useEffect(() => {
    registerSyncCleanup(() => {
      coordinator.cancelScheduled();
      setRecords([]);
      setSubmitted([]);
    });
    return () => registerSyncCleanup(null);
  }, [coordinator, registerSyncCleanup]);

  // Single live connectivity adapter shared by Work and Sync tabs.
  useEffect(() => {
    let active = true;
    let connected = true;
    const handleConnectivity = (state: NetInfoState) => {
      const isConnected = state.isConnected === true;
      onlineRef.current = isConnected;
      setOnline(isConnected);
      if (isConnected && !connected && statusRef.current === "signed-in") {
        void coordinator.sync({ force: true });
      }
      connected = isConnected;
    };

    netInfo
      .fetch()
      .then((state) => {
        if (active) handleConnectivity(state);
      })
      .catch(() => {});
    const unsubscribeNetInfo = netInfo.addEventListener(handleConnectivity);

    return () => {
      active = false;
      unsubscribeNetInfo();
    };
  }, [coordinator, netInfo]);

  useEffect(() => {
    if (status !== "signed-in") {
      coordinator.cancelScheduled();
      return;
    }

    let active = true;
    const load = () => {
      coordinator
        .list()
        .then((next) => {
          if (active) setRecords(next);
        })
        .catch(() => {});
    };
    const unsubscribe = coordinator.subscribe(load);
    load();
    void coordinator.sync({ force: true });
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") void coordinator.sync({ force: true });
    });

    return () => {
      active = false;
      unsubscribe();
      appState.remove();
    };
  }, [coordinator, status, userId]);

  const value = useMemo<SubmissionSyncValue>(
    () => ({
      records,
      submitted,
      online,
      client,
      worklistCache,
      save: (payload) => coordinator.save(payload),
      retryNow: (clientSubmissionId) => coordinator.retryNow(clientSubmissionId),
    }),
    [client, coordinator, online, records, submitted, worklistCache]
  );

  return (
    <SubmissionSyncContext.Provider value={value}>{children}</SubmissionSyncContext.Provider>
  );
}

export function useSubmissionSync() {
  const context = useContext(SubmissionSyncContext);
  if (!context) throw new Error("useSubmissionSync must be used inside SubmissionSyncProvider");
  return context;
}

/** Optional access for server-data hooks that can also run standalone in unit tests. */
export function useOptionalSubmissionSync() {
  return useContext(SubmissionSyncContext);
}

/**
 * Refresh server data once when returning focus to a tab after navigating away,
 * without re-triggering on initial mount or routine re-renders.
 */
export function useRefreshOnRefocus(refresh: () => void) {
  const refreshRef = useRef(refresh);
  const focusedOnce = useRef(false);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useFocusEffect(
    useCallback(() => {
      if (!focusedOnce.current) {
        focusedOnce.current = true;
        return;
      }
      refreshRef.current();
    }, [])
  );
}

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { apiClient } from "@/lib/api/client";
import type { ReadingSubmission } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthProvider";
import { durablePhotoStore } from "@/lib/readings/photo";
import { SubmissionCoordinator, type SubmissionOutcome } from "@/lib/sync/coordinator";
import type { QueuedSubmission } from "@/lib/sync/queue";
import { sqliteSubmissionQueue } from "@/lib/sync/sqliteQueue";

type SubmissionSyncValue = {
  /** Durable queue currently on this device, oldest first. */
  records: QueuedSubmission[];
  /** Confirmations received this session, newest first; the queue row is already cleared. */
  submitted: QueuedSubmission[];
  /** Device connectivity, so screens can show an always-visible offline indicator. */
  online: boolean;
  /** Increments after a confirmed submission so screens can refresh server data. */
  revision: number;
  save(payload: ReadingSubmission): Promise<SubmissionOutcome>;
  retryNow(clientSubmissionId?: string): Promise<void>;
};

const SubmissionSyncContext = createContext<SubmissionSyncValue | null>(null);

/**
 * App-level sync boundary: owns the durable queue, retries on launch, resume
 * and connectivity regain, and exposes queue state to screens.
 */
export function SubmissionSyncProvider({ children }: React.PropsWithChildren) {
  const { status } = useAuth();
  const [records, setRecords] = useState<QueuedSubmission[]>([]);
  const [submitted, setSubmitted] = useState<QueuedSubmission[]>([]);
  const [online, setOnline] = useState(true);
  const [revision, setRevision] = useState(0);

  const coordinator = useMemo(
    () =>
      new SubmissionCoordinator({
        queue: sqliteSubmissionQueue,
        submit: (payload) => apiClient.submitReading(payload),
        // The queued photo outlives every retry; delete it only on success.
        deleteImage: (payload) =>
          payload.image_uri ? durablePhotoStore.remove(payload.image_uri) : undefined,
        onSubmitted: (response, record) => {
          setRevision((value) => value + 1);
          setSubmitted((previous) => [record, ...previous].slice(0, 20));
        },
      }),
    []
  );

  useEffect(() => {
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
    return () => {
      active = false;
      unsubscribe();
    };
  }, [coordinator]);

  // Connectivity is display state only; the server response stays authoritative.
  useEffect(() => {
    let active = true;
    NetInfo.fetch()
      .then((state) => {
        if (active) setOnline(state.isConnected === true);
      })
      .catch(() => {});
    const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
      setOnline(state.isConnected === true);
    });
    return () => {
      active = false;
      unsubscribeNetInfo();
    };
  }, []);

  useEffect(() => {
    if (status !== "signed-in") return;
    // Connectivity is only a signal to try; the server response stays authoritative.
    void coordinator.sync({ force: true });
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") void coordinator.sync({ force: true });
    });
    let connected = true;
    const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
      const isConnected = state.isConnected === true;
      if (isConnected && !connected) void coordinator.sync({ force: true });
      connected = isConnected;
    });
    return () => {
      appState.remove();
      unsubscribeNetInfo();
    };
  }, [coordinator, status]);

  const value = useMemo<SubmissionSyncValue>(
    () => ({
      records,
      submitted,
      online,
      revision,
      save: (payload) => coordinator.save(payload),
      retryNow: (clientSubmissionId) => coordinator.retryNow(clientSubmissionId),
    }),
    [coordinator, records, submitted, online, revision]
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

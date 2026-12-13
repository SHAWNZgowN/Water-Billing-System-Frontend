import { File, Paths } from "expo-file-system";
import type { WorklistAssignment } from "@/lib/api/types";

/** Last successfully fetched worklist plus when it was fetched (epoch ms). */
export type CachedWorklist = {
  assignments: WorklistAssignment[];
  fetchedAt: number;
};

/**
 * Durable worklist cache behind the data/sync seam (fake this in tests).
 * Offline screens render the last fetched worklist from here.
 */
export interface WorklistCache {
  load(): Promise<CachedWorklist | null>;
  save(assignments: WorklistAssignment[], fetchedAt: number): Promise<void>;
  clear(): Promise<void>;
}

const CACHE_FILE = "worklist-cache.json";

/** File-backed cache in the app document directory (survives restarts). */
export const fileWorklistCache: WorklistCache = {
  async load() {
    const file = new File(Paths.document, CACHE_FILE);
    if (!file.exists) return null;
    try {
      const parsed = JSON.parse(await file.text()) as Partial<CachedWorklist>;
      if (!Array.isArray(parsed.assignments) || typeof parsed.fetchedAt !== "number") {
        return null;
      }
      return { assignments: parsed.assignments, fetchedAt: parsed.fetchedAt };
    } catch {
      return null;
    }
  },
  async save(assignments, fetchedAt) {
    const file = new File(Paths.document, CACHE_FILE);
    file.create({ overwrite: true });
    await file.write(JSON.stringify({ assignments, fetchedAt }));
  },
  async clear() {
    const file = new File(Paths.document, CACHE_FILE);
    if (file.exists) file.delete();
  },
};

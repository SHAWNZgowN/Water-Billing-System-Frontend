import { Directory, File, Paths } from "expo-file-system";

/** Writes fetched meter photos to local files; the viewer only needs a uri. */
export interface ReadingImageCache {
  /** Store the bytes and return the local file uri. */
  save(readingId: number, bytes: Uint8Array, contentType: string): Promise<string>;
  /** Delete all cached meter photos (e.g. on sign-out or session expiry). */
  clear(): Promise<void>;
}

const CACHE_DIRECTORY = "reading-images";
// Photos are cheap to re-fetch, so the cache keeps a few and drops the oldest.
const MAX_CACHED_IMAGES = 8;

export const fileReadingImageCache: ReadingImageCache = {
  async save(readingId, bytes, contentType) {
    const directory = new Directory(Paths.cache, CACHE_DIRECTORY);
    if (!directory.exists) directory.create({ idempotent: true });
    const file = new File(directory, `${readingId}.${extensionFor(contentType)}`);
    file.create({ overwrite: true });
    await file.write(bytes);
    prune(directory, file.uri);
    return file.uri;
  },
  async clear() {
    const directory = new Directory(Paths.cache, CACHE_DIRECTORY);
    if (directory.exists) directory.delete();
  },
};

function extensionFor(contentType: string) {
  return contentType === "image/png" ? "png" : "jpg";
}

/** Best-effort cap: stale files must never block showing the fetched photo. */
function prune(directory: Directory, currentUri: string) {
  try {
    const stale = directory
      .list()
      .filter((entry): entry is File => entry instanceof File && entry.uri !== currentUri)
      .sort((a, b) => (a.lastModified ?? 0) - (b.lastModified ?? 0));
    const overCap = stale.length + 1 - MAX_CACHED_IMAGES;
    for (const file of stale.slice(0, Math.max(0, overCap))) file.delete();
  } catch {
    // Cache cleanup is best-effort.
  }
}

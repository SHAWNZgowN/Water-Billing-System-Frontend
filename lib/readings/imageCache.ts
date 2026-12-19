import { Directory, File, Paths } from "expo-file-system";

/** Non-2xx HTTP status surfaced by a streamed meter-photo download. */
export class ImageDownloadHttpError extends Error {
  constructor(
    readonly status: number,
    message = `Image download failed with HTTP ${status}.`
  ) {
    super(message);
    this.name = "ImageDownloadHttpError";
  }
}

/** Streams fetched meter photos directly to local files; the viewer only needs a uri. */
export interface ReadingImageCache {
  /** Stream an authenticated image directly to disk cache and return the local file uri. */
  download(
    readingId: number,
    url: string,
    headers: Record<string, string>,
    signal?: AbortSignal
  ): Promise<string>;
  /** Delete all cached meter photos (e.g. on sign-out or session expiry). */
  clear(): Promise<void>;
}

const CACHE_DIRECTORY = "reading-images";
// Photos are cheap to re-fetch, so the cache keeps a few and drops the oldest.
const MAX_CACHED_IMAGES = 8;

export const fileReadingImageCache: ReadingImageCache = {
  async download(readingId, url, headers, signal) {
    const directory = new Directory(Paths.cache, CACHE_DIRECTORY);
    if (!directory.exists) directory.create({ idempotent: true });
    const destination = new File(directory, `${readingId}.jpg`);
    try {
      const file = await File.downloadFileAsync(url, destination, {
        headers,
        idempotent: true,
        signal,
      });
      prune(directory, file.uri);
      return file.uri;
    } catch (error) {
      // Android streams directly to destination; remove any partial file on failure.
      try {
        if (destination.exists) destination.delete();
      } catch {
        // Best-effort cleanup.
      }
      const status = extractDownloadHttpStatus(error);
      if (status !== null) throw new ImageDownloadHttpError(status);
      throw error;
    }
  },
  async clear() {
    const directory = new Directory(Paths.cache, CACHE_DIRECTORY);
    if (directory.exists) directory.delete();
  },
};

function extractDownloadHttpStatus(error: unknown): number | null {
  if (error instanceof ImageDownloadHttpError) return error.status;
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) {
      return status;
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  const match = message.match(/response has status:?\s*(\d{3})|\bHTTP\s+(\d{3})\b/i);
  const code = match ? Number(match[1] ?? match[2]) : NaN;
  return Number.isInteger(code) && code >= 100 && code <= 599 ? code : null;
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

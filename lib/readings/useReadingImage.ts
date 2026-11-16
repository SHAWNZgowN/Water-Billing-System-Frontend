import { useQuery } from "@tanstack/react-query";
import { ApiError, apiClient, type ApiClient } from "@/lib/api/client";

export type ReadingImageResult = {
  status: "loading" | "ready" | "error";
  uri: string | null;
  error: string | null;
  denied: boolean;
  canRetry: boolean;
  retry(): void;
};

const DENIED_MESSAGE = "You don't have permission to view this meter photo.";
const MISSING_MESSAGE = "This meter photo isn't available.";
const FAILED_MESSAGE = "Couldn't load the meter photo. Check your connection and try again.";

/** Authenticated meter-photo bytes for one submitted reading. */
export function useReadingImage(
  readingId: number | null,
  client: Pick<ApiClient, "readingImage"> = apiClient
): ReadingImageResult {
  const query = useQuery({
    queryKey: ["reading-image", readingId],
    queryFn: () => client.readingImage(readingId as number),
    enabled: readingId !== null,
  });

  const statusCode = query.error instanceof ApiError ? query.error.status : 0;

  return {
    status:
      readingId === null || query.isError
        ? "error"
        : query.isPending
          ? "loading"
          : "ready",
    uri: query.data ?? null,
    error:
      readingId === null
        ? MISSING_MESSAGE
        : query.isError
          ? statusCode === 403
            ? DENIED_MESSAGE
            : statusCode === 404
              ? MISSING_MESSAGE
              : FAILED_MESSAGE
          : null,
    denied: statusCode === 403,
    canRetry: readingId !== null && statusCode !== 403 && statusCode !== 404,
    retry: () => void query.refetch(),
  };
}

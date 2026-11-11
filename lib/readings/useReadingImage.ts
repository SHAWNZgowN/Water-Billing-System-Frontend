import { useCallback, useEffect, useState } from "react";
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
  const [nonce, setNonce] = useState(0);
  const [status, setStatus] = useState<ReadingImageResult["status"]>("loading");
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [canRetry, setCanRetry] = useState(true);

  const retry = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    if (readingId === null) {
      setStatus("error");
      setError(MISSING_MESSAGE);
      setDenied(false);
      setCanRetry(false);
      return;
    }
    let active = true;
    setStatus("loading");
    setError(null);
    setDenied(false);
    setCanRetry(true);
    client
      .readingImage(readingId)
      .then((dataUri) => {
        if (!active) return;
        setUri(dataUri);
        setStatus("ready");
      })
      .catch((cause) => {
        if (!active) return;
        const statusCode = cause instanceof ApiError ? cause.status : 0;
        setDenied(statusCode === 403);
        setCanRetry(statusCode !== 403 && statusCode !== 404);
        setError(
          statusCode === 403
            ? DENIED_MESSAGE
            : statusCode === 404
              ? MISSING_MESSAGE
              : FAILED_MESSAGE
        );
        setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [client, nonce, readingId]);

  return { status, uri, error, denied, canRetry, retry };
}

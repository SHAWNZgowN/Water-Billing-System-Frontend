import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { ApiClient, ApiError } from "@/lib/api/client";
import type { TokenStore } from "@/lib/api/tokenStore";
import type { ReadingHistoryEntry, WorklistAssignment, WorklistStop } from "@/lib/api/types";
import type { ReadingImageCache } from "@/lib/readings/imageCache";
import { useReadingImage, type ReadingImageResult } from "@/lib/readings/useReadingImage";
import { HistoryScreen } from "@/app/(tabs)/history";
import { WorkScreen } from "@/app/(tabs)/work";
import { ImageViewer } from "@/components/readings/ImageViewer";
import type { WorklistResult } from "@/lib/worklist/useWorklist";

class FakeTokenStore implements TokenStore {
  refreshToken: string | null = null;

  async getRefreshToken() {
    return this.refreshToken;
  }

  async setRefreshToken(token: string) {
    this.refreshToken = token;
  }

  async clear() {
    this.refreshToken = null;
  }
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const imageResponse = () =>
  new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer, {
    status: 200,
    headers: { "Content-Type": "image/jpeg" },
  });

const IMAGE_URI = "file:///cache/reading-images/555.jpg";

const fakeImageCache = (uri = IMAGE_URI) => {
  const save = jest.fn(async () => uri);
  const clear = jest.fn(async () => {});
  return { cache: { save, clear } satisfies ReadingImageCache, save, clear };
};

const makeClient = (fetcher: typeof fetch, cache = fakeImageCache().cache) =>
  new ApiClient("https://api.test/api/v1", new FakeTokenStore(), fetcher, cache);

// Fresh client per render so tests share no query cache.
const wrapper = ({ children }: { children: React.ReactNode }) => {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

describe("authenticated reading image through the boundary", () => {
  it("fetches the image bytes from the permission-checked endpoint with the Bearer token", async () => {
    let requestedUrl = "";
    let requestedInit: RequestInit | undefined;
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/token/")) {
        return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
      }
      requestedUrl = String(input);
      requestedInit = init;
      return imageResponse();
    };
    const { cache, save } = fakeImageCache();
    const client = makeClient(fetcher, cache);
    await client.signIn({ username: "reader", password: "secret" });

    await expect(client.readingImage(555)).resolves.toBe(IMAGE_URI);
    expect(requestedUrl).toBe("https://api.test/api/v1/plumber/readings/555/image/");
    expect(requestedInit?.method ?? "GET").toBe("GET");
    expect(new Headers(requestedInit?.headers).get("Authorization")).toBe("Bearer access-1");
    expect(save).toHaveBeenCalledWith(555, new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg");
  });

  it("refreshes once and replays the image request", async () => {
    const authorizations: (string | null)[] = [];
    let imageRequests = 0;
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/token/")) {
        return jsonResponse(200, { access: "access-1", refresh: "refresh-1" });
      }
      if (url.endsWith("/token/refresh/")) {
        return jsonResponse(200, { access: "access-2" });
      }
      authorizations.push(new Headers(init?.headers).get("Authorization"));
      imageRequests += 1;
      return imageRequests === 1 ? jsonResponse(401, { detail: "expired" }) : imageResponse();
    };
    const client = makeClient(fetcher);
    await client.signIn({ username: "reader", password: "secret" });

    await expect(client.readingImage(555)).resolves.toBe(IMAGE_URI);
    expect(authorizations).toEqual(["Bearer access-1", "Bearer access-2"]);
  });

  it("keeps denied access distinct from a missing image", async () => {
    const fetcherFor = (status: number, detail: string): typeof fetch => async (input) =>
      String(input).endsWith("/token/")
        ? jsonResponse(200, { access: "access-1", refresh: "refresh-1" })
        : jsonResponse(status, { detail });
    const deniedClient = makeClient(fetcherFor(403, "You do not have permission to perform this action."));
    const missingClient = makeClient(fetcherFor(404, "Not found."));
    await deniedClient.signIn({ username: "reader", password: "secret" });
    await missingClient.signIn({ username: "reader", password: "secret" });

    const denied = await deniedClient.readingImage(555).catch((cause) => cause);
    expect(denied).toBeInstanceOf(ApiError);
    expect(denied.status).toBe(403);

    const missing = await missingClient.readingImage(555).catch((cause) => cause);
    expect(missing).toBeInstanceOf(ApiError);
    expect(missing.status).toBe(404);
  });
});

describe("useReadingImage", () => {
  const clientFor = (readingImage: jest.Mock) =>
    ({ readingImage }) as Pick<ApiClient, "readingImage">;

  it("loads the authenticated image", async () => {
    const client = clientFor(jest.fn(async () => IMAGE_URI));
    const hook = await renderHook(() => useReadingImage(555, client), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.uri).toBe(IMAGE_URI);
    expect(hook.result.current.error).toBeNull();
  });

  it("renders denied access as a clear non-retryable state", async () => {
    const client = clientFor(
      jest.fn(async () => Promise.reject(new ApiError("Forbidden.", 403)))
    );
    const hook = await renderHook(() => useReadingImage(555, client), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.denied).toBe(true);
    expect(hook.result.current.error).toMatch(/don't have permission/);
    expect(hook.result.current.canRetry).toBe(false);
  });

  it("renders a missing image without offering a pointless retry", async () => {
    const client = clientFor(
      jest.fn(async () => Promise.reject(new ApiError("Not found.", 404)))
    );
    const hook = await renderHook(() => useReadingImage(555, client), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.error).toMatch(/isn't available/);
    expect(hook.result.current.canRetry).toBe(false);
  });

  it("offers a retry after a connection failure", async () => {
    const loading = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce(IMAGE_URI);
    const client = clientFor(loading);
    const hook = await renderHook(() => useReadingImage(555, client), { wrapper });

    await waitFor(() => expect(hook.result.current.status).toBe("error"));
    expect(hook.result.current.canRetry).toBe(true);

    await act(async () => hook.result.current.retry());
    await waitFor(() => expect(hook.result.current.status).toBe("ready"));
    expect(hook.result.current.uri).toBe(IMAGE_URI);
    expect(loading).toHaveBeenCalledTimes(2);
  });
});

const historyEntry = (overrides: Partial<ReadingHistoryEntry> = {}): ReadingHistoryEntry => ({
  reading_id: 42,
  status: "pending",
  account_number: "ACC-2026-002",
  meter_serial_number: "MTR-2026-002",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "150.500",
  previous_reading: "145.000",
  consumption: "5.500",
  is_abnormal: false,
  meter_condition: "normal",
  route_stop_id: 102,
  remarks: "",
  rejection_reason: "",
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  is_billable: false,
  has_image: true,
  image_url: "/api/v1/plumber/readings/42/image/",
  ...overrides,
});

function ViewerRoute({
  readingId,
  client,
  onClose,
}: {
  readingId: number;
  client: Pick<ApiClient, "readingImage">;
  onClose: () => void;
}) {
  const result = useReadingImage(readingId, client);
  return <ImageViewer readingId={readingId} result={result} onClose={onClose} />;
}

// Keeps history mounted underneath the viewer, like the pushed route does.
function HistoryWithViewer({ client }: { client: Pick<ApiClient, "readingImage"> }) {
  const [readingId, setReadingId] = useState<number | null>(null);
  return (
    <Fragment>
      <HistoryScreen
        result={{ status: "ready", readings: [historyEntry()], error: null, refresh: () => {} }}
        onOpenImage={setReadingId}
      />
      {readingId !== null ? (
        <ViewerRoute readingId={readingId} client={client} onClose={() => setReadingId(null)} />
      ) : null}
    </Fragment>
  );
}

describe("Image viewer screen", () => {
  it("opens full-screen from a history entry and closes back to the detail", async () => {
    const readingImage = jest.fn(async () => IMAGE_URI);
    const screen = await render(<HistoryWithViewer client={{ readingImage }} />, { wrapper });

    await fireEvent.press(screen.getByLabelText("Reading ACC-2026-002 2026-01 2026-01-15"));
    await fireEvent.press(screen.getByLabelText("View meter photo"));

    await waitFor(() => expect(screen.getByLabelText("Meter photo")).toBeTruthy());
    expect(readingImage).toHaveBeenCalledWith(42);
    expect(screen.getByText("Reading 42")).toBeTruthy();
    expect(screen.getByText("Fetched with your sign-in; not a public link.")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Close meter photo"));

    expect(screen.queryByLabelText("Meter photo")).toBeNull();
    expect(screen.getByText("Reading ID 42")).toBeTruthy();
  });

  it("renders loading, denied, and missing states without crashing", async () => {
    const base: ReadingImageResult = {
      status: "loading",
      uri: null,
      error: null,
      denied: false,
      canRetry: true,
      retry: () => {},
    };

    const loading = await render(<ImageViewer readingId={42} result={base} onClose={() => {}} />);
    expect(loading.getByLabelText("Loading meter photo")).toBeTruthy();
    await loading.unmount();

    const denied = await render(
      <ImageViewer
        readingId={42}
        result={{
          ...base,
          status: "error",
          error: "You don't have permission to view this meter photo.",
          denied: true,
          canRetry: false,
        }}
        onClose={() => {}}
      />
    );
    expect(denied.getByText(/don't have permission/)).toBeTruthy();
    expect(denied.queryByLabelText("Try again")).toBeNull();
    await denied.unmount();

    const missing = await render(
      <ImageViewer
        readingId={42}
        result={{
          ...base,
          status: "error",
          error: "This meter photo isn't available.",
          canRetry: false,
        }}
        onClose={() => {}}
      />
    );
    expect(missing.getByText(/isn't available/)).toBeTruthy();
  });

  it("opens the viewer from a worklist stop with an image", async () => {
    const stop = (overrides: Partial<WorklistStop> = {}): WorklistStop => ({
      route_stop_id: 101,
      sequence: 1,
      account_number: "ACC-2026-001",
      customer_name: "Maria Santos",
      address: "12 Rizal Street",
      barangay: "Poblacion",
      account_status: "active",
      meter_serial_number: "MTR-2026-001",
      meter_initial_reading: "100.000",
      meter_is_active: true,
      is_writable: false,
      previous_reading: "110.000",
      reading_state: "pending",
      reading_id: 555,
      current_reading: "120.500",
      consumption: "10.500",
      is_abnormal: false,
      meter_condition: "normal",
      has_image: true,
      image_url: "/api/v1/plumber/readings/555/image/",
      ...overrides,
    });
    const assignment: WorklistAssignment = {
      assignment_id: 42,
      route_id: 7,
      route_name: "Poblacion North",
      route_code: "R-007",
      billing_period: "2026-01",
      status: "active",
      total_stops: 1,
      completed_stops: 1,
      remaining_stops: 0,
      stops: [stop()],
    };
    const result: WorklistResult = {
      status: "ready",
      assignments: [assignment],
      stale: false,
      online: true,
      fetchedAt: 1700000000000,
      error: null,
      refresh: () => {},
    };
    const onOpenImage = jest.fn();
    const screen = await render(<WorkScreen result={result} onOpenImage={onOpenImage} />);

    await fireEvent.press(screen.getByLabelText(/^Assignment /));
    await fireEvent.press(screen.getByLabelText(/^Stop 1:/));
    await fireEvent.press(screen.getByLabelText("View meter photo"));

    expect(onOpenImage).toHaveBeenCalledWith(555);
  });
});

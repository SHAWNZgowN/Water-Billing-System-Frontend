import { ApiClient } from "@/lib/api/client";
import type { TokenStore } from "@/lib/api/tokenStore";
import type { ReadingSubmission, ReadingSubmissionResponse } from "@/lib/api/types";
import { ApiError } from "@/lib/api/client";
import { MAX_IMAGE_BYTES, preparePhoto, type PhotoStore } from "@/lib/readings/photo";
import { SubmissionCoordinator } from "@/lib/sync/coordinator";
import { createMemoryQueue, type QueuedSubmission } from "@/lib/sync/queue";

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

const submission = (overrides: Partial<ReadingSubmission> = {}): ReadingSubmission => ({
  account_number: "ACC-2026-002",
  meter_serial_number: "MTR-2026-002",
  billing_period: "2026-01",
  reading_date: "2026-01-15",
  current_reading: "150.500",
  meter_condition: "normal",
  remarks: "",
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  ...overrides,
});

const serverResponse = (): ReadingSubmissionResponse => ({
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
  tariff: null,
  estimated_amount: "125.00",
  breakdown: [],
  client_submission_id: "c8a74e50-2d7c-48c9-bb2e-33671a5ff634",
  idempotent_replay: false,
  meter_image: null,
});

/** Fake file storage: a map of uri -> byte size, plus move/remove tracking. */
function fakeStore(initial: Record<string, number> = {}) {
  const files = new Map(Object.entries(initial));
  const moves: { from: string; to: string }[] = [];
  const removed: string[] = [];
  const store: PhotoStore & {
    moves: { from: string; to: string }[];
    removed: string[];
    grow(uri: string, size: number): void;
  } = {
    async move(from, to) {
      moves.push({ from, to });
      files.set(to, files.get(from) ?? 0);
      files.delete(from);
    },
    async size(uri) {
      return files.get(uri) ?? 0;
    },
    async remove(uri) {
      removed.push(uri);
      files.delete(uri);
    },
    moves,
    removed,
    grow(uri, size) {
      files.set(uri, size);
    },
  };
  return store;
}

/** Compressor whose outputs take sizes from a queue (bytes, in call order). */
function fakeCompressor(store: ReturnType<typeof fakeStore>, sizes: number[]) {
  let call = 0;
  return {
    compress: jest.fn(async (uri: string, _width: number, _quality: number) => {
      const size = sizes[Math.min(call, sizes.length - 1)];
      const output = `${uri}#compressed-${call++}`;
      store.grow(output, size);
      return output;
    }),
  };
}

describe("preparePhoto with fake storage", () => {
  it("compresses until the photo fits the 5 MiB cap, then moves it durably", async () => {
    const store = fakeStore();
    const compressor = fakeCompressor(store, [6 * 1024 * 1024, 1 * 1024 * 1024]);

    const destination = await preparePhoto(
      "file://cache/camera.jpg",
      "file://documents/meter-photos/uuid.jpg",
      store,
      compressor
    );

    expect(destination).toBe("file://documents/meter-photos/uuid.jpg");
    expect(compressor.compress).toHaveBeenCalledTimes(2);
    // Second attempt is resized and compressed harder than the first.
    expect(compressor.compress.mock.calls[0].slice(1)).toEqual([1600, 0.8]);
    expect(compressor.compress.mock.calls[1].slice(1)).toEqual([1120, 0.6]);
    expect(store.moves).toEqual([
      {
        from: "file://cache/camera.jpg#compressed-0#compressed-1",
        to: "file://documents/meter-photos/uuid.jpg",
      },
    ]);
  });

  it("fails without a durable move when the photo never fits the cap", async () => {
    const store = fakeStore();
    const compressor = fakeCompressor(store, [6 * 1024 * 1024]);

    await expect(
      preparePhoto(
        "file://cache/camera.jpg",
        "file://documents/meter-photos/uuid.jpg",
        store,
        compressor
      )
    ).rejects.toThrow(/5 MB/);
    expect(store.moves).toEqual([]);
    expect(compressor.compress).toHaveBeenCalledTimes(6);
  });

  it("accepts a photo already at the cap", async () => {
    const store = fakeStore();
    const compressor = fakeCompressor(store, [MAX_IMAGE_BYTES]);

    await expect(
      preparePhoto("file://cache/a.jpg", "file://documents/d.jpg", store, compressor)
    ).resolves.toBe("file://documents/d.jpg");
    expect(compressor.compress).toHaveBeenCalledTimes(1);
  });
});

describe("image-carrying submissions through the queue", () => {
  const imagePayload = (overrides: Partial<ReadingSubmission> = {}) =>
    submission({ image_uri: "file://documents/meter-photos/uuid.jpg", ...overrides });

  const coordinatorHarness = (options: { fail?: unknown } = {}) => {
    const queue = createMemoryQueue();
    const store = fakeStore();
    const submit = jest.fn(async () => {
      if (options.fail !== undefined) throw options.fail;
      return serverResponse();
    });
    const deleteImage = jest.fn();
    const coordinator = new SubmissionCoordinator({
      queue,
      submit,
      deleteImage,
      now: () => 1_000,
      schedule: () => 1,
      cancelSchedule: () => {},
    });
    return { queue, store, submit, deleteImage, coordinator };
  };

  it("persists the image path before uploading and retries keep it", async () => {
    const h = coordinatorHarness({ fail: new TypeError("Network request failed") });

    const outcome = await h.coordinator.save(imagePayload());
    expect(outcome.status).toBe("queued");
    expect(h.deleteImage).not.toHaveBeenCalled();

    // The durable record carries the image so a restart can retry it.
    const [record] = await h.queue.list();
    expect(record.payload.image_uri).toBe("file://documents/meter-photos/uuid.jpg");

    await h.coordinator.sync({ force: true });
    expect(h.submit).toHaveBeenCalledTimes(2);
    expect(h.submit).toHaveBeenLastCalledWith(imagePayload());
    expect(h.deleteImage).not.toHaveBeenCalled();
    expect(h.queue.list()).resolves.toHaveLength(1);
  });

  it("deletes the local image once, only after confirmed server success", async () => {
    const h = coordinatorHarness();

    await h.coordinator.save(imagePayload());

    expect(h.submit).toHaveBeenCalledTimes(1);
    expect(h.deleteImage).toHaveBeenCalledTimes(1);
    expect(h.deleteImage).toHaveBeenCalledWith(imagePayload());
    await expect(h.queue.list()).resolves.toEqual([]);
  });
});

describe("multipart submission payload shape", () => {
  const makeClient = (fetcher: typeof fetch) =>
    new ApiClient("https://api.test/api/v1", new FakeTokenStore(), fetcher);

  it("sends multipart form data with the meter image when one is attached", async () => {
    let request: RequestInit | undefined;
    const client = makeClient(async (input, init) => {
      if (String(input).endsWith("/token/")) {
        return new Response(JSON.stringify({ access: "a", refresh: "r" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      request = init;
      return new Response(JSON.stringify(serverResponse()), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    });
    await client.signIn({ username: "reader", password: "secret" });

    await client.submitReading(submission({ image_uri: "file://docs/meter-photos/uuid.jpg" }));

    expect(request?.method).toBe("POST");
    expect(new Headers(request?.headers).get("Content-Type")).toBeNull();
    const body = request?.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("account_number")).toBe("ACC-2026-002");
    expect(body.get("client_submission_id")).toBe(
      "c8a74e50-2d7c-48c9-bb2e-33671a5ff634"
    );
    expect(body.get("image_uri")).toBeNull();
  });

  it("keeps plain JSON submissions free of local image fields", async () => {
    let request: RequestInit | undefined;
    const client = makeClient(async (input, init) => {
      if (String(input).endsWith("/token/")) {
        return new Response(JSON.stringify({ access: "a", refresh: "r" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      request = init;
      return new Response(JSON.stringify(serverResponse()), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    });
    await client.signIn({ username: "reader", password: "secret" });

    await client.submitReading(submission());

    expect(JSON.parse(String(request?.body))).toEqual(submission());
  });
});

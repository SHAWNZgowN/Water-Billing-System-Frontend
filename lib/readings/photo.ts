import { Directory, File, Paths } from "expo-file-system";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";

/** Backend upload contract: at most 5 MiB per JPEG/PNG meter image. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** File seam so tests can fake storage; backed by expo-file-system in the app. */
export interface PhotoStore {
  /** Move the source file to the destination path, replacing any previous file. */
  move(sourceUri: string, destinationUri: string): Promise<void>;
  /** Size in bytes of the file at the uri. */
  size(uri: string): Promise<number>;
  remove(uri: string): Promise<void>;
}

/** Resize/compress seam so tests can fake expo-image-manipulator. */
export interface PhotoCompressor {
  compress(uri: string, resizeWidth: number, quality: number): Promise<string>;
}

/**
 * Progressive resize/compress until the photo fits the 5 MiB contract, then
 * move it into durable storage. Throws when it cannot fit, leaving the
 * camera's cache file untouched so the reader can retry.
 */
export async function preparePhoto(
  cameraUri: string,
  destinationUri: string,
  store: PhotoStore,
  compressor: PhotoCompressor
): Promise<string> {
  let uri = cameraUri;
  let width = 1600;
  let quality = 0.8;
  for (let attempt = 0; attempt < 6; attempt++) {
    uri = await compressor.compress(uri, width, quality);
    if ((await store.size(uri)) <= MAX_IMAGE_BYTES) {
      await store.move(uri, destinationUri);
      return destinationUri;
    }
    width = Math.round(width * 0.7);
    quality = Math.max(0.3, Number((quality - 0.2).toFixed(1)));
  }
  throw new Error("This photo can't be saved under the 5 MB limit. Try again.");
}

/** Durable documents path keyed by the submission UUID, so retries reuse it. */
export function durablePhotoDestination(clientSubmissionId: string): string {
  const photos = new Directory(Paths.document, "meter-photos");
  if (!photos.exists) photos.create();
  return new File(photos, `${clientSubmissionId}.jpg`).uri;
}

/** Real store: meter photos live in app documents, safe from cache eviction. */
export const durablePhotoStore: PhotoStore = {
  async move(sourceUri, destinationUri) {
    await new File(sourceUri).move(new File(destinationUri), { overwrite: true });
  },

  async size(uri) {
    const file = new File(uri);
    return file.exists ? file.size : 0;
  },

  async remove(uri) {
    const file = new File(uri);
    if (file.exists) file.delete();
  },
};

/** Real compressor: JPEG output only, so the size contract is predictable. */
export const imageManipulatorCompressor: PhotoCompressor = {
  async compress(uri, resizeWidth, quality) {
    const result = await manipulateAsync(
      uri,
      [{ resize: { width: resizeWidth } }],
      { compress: quality, format: SaveFormat.JPEG }
    );
    return result.uri;
  },
};

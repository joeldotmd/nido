import { openNestFile } from "./file-bytes.js";
import { resolveContentPath } from "./inspect.js";

const SIGNATURE_BYTES = 12;

export type ImageRead =
  | { kind: "image"; path: string; mediaType: string; size: number; data: Uint8Array<ArrayBuffer> }
  | { kind: "too-large"; path: string; mediaType: string; size: number }
  | { kind: "not-image"; path: string };

/** Checks only the file signature. The rest of the image may be invalid. */
function imageTypeOf(start: Uint8Array): string | null {
  const text = String.fromCharCode(...start);
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8) === "WEBP") return "image/webp";
  return null;
}

/** Reads PNG, JPEG, GIF, or WebP data only if the file fits within `maxBytes`. */
export async function readImage(
  rootPath: string,
  inputPath: string,
  maxBytes: number,
): Promise<ImageRead> {
  const path = resolveContentPath(rootPath, inputPath).relativePath;
  const { handle, size } = await openNestFile(rootPath, path);
  try {
    const start = new Uint8Array(SIGNATURE_BYTES);
    const { bytesRead } = await handle.read(start, 0, SIGNATURE_BYTES, 0);
    const mediaType = imageTypeOf(start.subarray(0, bytesRead));
    if (mediaType === null) return { kind: "not-image", path };
    if (size > maxBytes) return { kind: "too-large", path, mediaType, size };
    const data = new Uint8Array(size);
    const read = await handle.read(data, 0, size, 0);
    return { kind: "image", path, mediaType, size, data: data.subarray(0, read.bytesRead) };
  } finally {
    await handle.close();
  }
}

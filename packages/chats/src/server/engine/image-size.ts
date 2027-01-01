export type ImageSize = { mimeType: string; width: number; height: number };

/**
 * Returns the image type and pixel dimensions from the header, or null if either is unknown.
 * JPEG dimensions account for the rotation specified in Exif data.
 */
export function imageSize(bytes: Buffer): ImageSize | null {
  try {
    return png(bytes) ?? gif(bytes) ?? webp(bytes) ?? jpeg(bytes);
  } catch {
    // The header is cut short.
    return null;
  }
}

function png(bytes: Buffer): ImageSize | null {
  if (bytes.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n") return null;
  return {
    mimeType: "image/png",
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

function gif(bytes: Buffer): ImageSize | null {
  if (!/^GIF8[79]a$/.test(bytes.toString("latin1", 0, 6))) return null;
  return { mimeType: "image/gif", width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

function webp(bytes: Buffer): ImageSize | null {
  const mark = (at: number) => bytes.toString("latin1", at, at + 4);
  if (mark(0) !== "RIFF" || mark(8) !== "WEBP") return null;
  const mimeType = "image/webp";
  switch (mark(12)) {
    case "VP8 ":
      return {
        mimeType,
        width: bytes.readUInt16LE(26) & 0x3fff,
        height: bytes.readUInt16LE(28) & 0x3fff,
      };
    case "VP8L": {
      const bits = bytes.readUInt32LE(21);
      return { mimeType, width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case "VP8X":
      return { mimeType, width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    default:
      return null;
  }
}

function jpeg(bytes: Buffer): ImageSize | null {
  if (bytes.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  let sideways = false;
  while (bytes[at] === 0xff) {
    const marker = bytes.readUInt8(at + 1);
    // Extra 0xff bytes may come before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Frame headers give the dimensions. Skip C4, C8, and CC in this range (tables and extensions).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const [across, down] = [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
      return {
        mimeType: "image/jpeg",
        width: sideways ? down : across,
        height: sideways ? across : down,
      };
    }
    const next = at + 2 + bytes.readUInt16BE(at + 2);
    if (marker === 0xe1) sideways ||= isSideways(bytes.subarray(at + 4, next));
    at = next;
  }
  return null;
}

/** Exif orientations 5 through 8 swap width and height. */
function isSideways(exif: Buffer): boolean {
  if (exif.toString("latin1", 0, 6) !== "Exif\0\0") return false;
  const tiff = exif.subarray(6);
  const little = tiff.toString("latin1", 0, 2) === "II";
  const short = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  try {
    const tags = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let tag = 0; tag < short(tags); tag++) {
      const at = tags + 2 + tag * 12;
      if (short(at) === 0x0112) return short(at + 8) >= 5 && short(at + 8) <= 8;
    }
  } catch {
    // Keep the frame dimensions if the Exif data is damaged.
  }
  return false;
}

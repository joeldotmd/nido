import { posix } from "node:path";
import type { Readable } from "node:stream";
import { parseStream, selectCover } from "music-metadata";
import type { NidoSettings } from "../settings/settings-keys.js";
import { isStampTrusted } from "../filesystem/stamp-trust.js";
import type { AudioDetails, AudioDetailsLimits } from "./content-contract.js";
import { openNestFile } from "./file-bytes.js";
import { fileExtension, mediaInfoFor } from "./media-types.js";
import { ContentReadError } from "./read.js";
import { replaceControlCharacters } from "../utils/control-characters.js";

const BYTES_PER_MB = 1_048_576;
/** The longest text kept from a tag, in characters. */
const TEXT_LIMIT = 500;

export function audioDetailsLimitsFromSettings(
  values: Pick<NidoSettings, "preview.audioDetailsLimitMB" | "preview.coverArtLimitMB">,
): AudioDetailsLimits {
  return {
    readBytes: Math.round(values["preview.audioDetailsLimitMB"] * BYTES_PER_MB),
    coverBytes: Math.round(values["preview.coverArtLimitMB"] * BYTES_PER_MB),
  };
}

/** A cover image: its type, checked from its bytes, and the bytes. */
export type AudioCover = { mediaType: string; data: Uint8Array };

export type AudioDetailsRead = {
  details: AudioDetails;
  cover: AudioCover | null;
  /** The file's `size:mtimeNs` when it was read. */
  revision: string;
};

// Byte signatures of the image types a cover may be. Anything else, SVG included, is left out.
const COVER_SIGNATURES: { mediaType: string; matches: (bytes: Uint8Array) => boolean }[] = [
  { mediaType: "image/jpeg", matches: (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]) },
  {
    mediaType: "image/png",
    matches: (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    mediaType: "image/gif",
    matches: (bytes) => ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a",
  },
  {
    mediaType: "image/webp",
    matches: (bytes) => ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP",
  },
];

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return bytes.length < end ? "" : String.fromCharCode(...bytes.subarray(start, end));
}

/** The image type a cover's bytes show, or null when they aren't JPEG, PNG, GIF or WebP. */
export function coverMediaType(bytes: Uint8Array): string | null {
  return COVER_SIGNATURES.find((signature) => signature.matches(bytes))?.mediaType ?? null;
}

/**
 * Replaces control characters with spaces, trims, and cuts to 500 code points. Empty text is null.
 */
export function cleanTagText(value: string | undefined): string | null {
  if (value === undefined) return null;
  const text = Array.from(replaceControlCharacters(value).trim())
    .slice(0, TEXT_LIMIT)
    .join("")
    .trim();
  return text === "" ? null : text;
}

const OGG_EXTENSIONS = new Set(["ogg", "oga", "opus"]);

/**
 * Pass at most `limits.readBytes` from the start but use the full file size to estimate duration.
 * Parse failures return empty details.
 */
export async function parseAudioDetails(
  stream: Readable,
  file: { name: string; size: number },
  limits: AudioDetailsLimits,
): Promise<{ details: AudioDetails; cover: AudioCover | null }> {
  const complete = file.size <= limits.readBytes;
  // An Ogg file's duration is in its last page, so it's only known when the whole file is read.
  const ogg = OGG_EXTENSIONS.has(fileExtension(file.name.toLowerCase()));
  let metadata;
  try {
    metadata = await parseStream(
      stream,
      { mimeType: mediaInfoFor(file.name).mediaType, path: file.name, size: file.size },
      {
        duration: ogg && complete,
        skipPostHeaders: !complete,
        maxMemoryAllocation: Math.max(1, limits.readBytes),
      },
    );
  } catch {
    return { details: emptyDetails(), cover: null };
  } finally {
    stream.destroy();
  }

  const picture = selectCover(metadata.common.picture);
  const coverType =
    picture && picture.data.length <= limits.coverBytes ? coverMediaType(picture.data) : null;
  const cover = picture && coverType ? { mediaType: coverType, data: picture.data.slice() } : null;
  const duration = metadata.format.duration;
  const durationKnown = !(ogg && !complete) && Number.isFinite(duration) && duration! > 0;

  return {
    details: {
      title: cleanTagText(metadata.common.title),
      artist: cleanTagText(metadata.common.artist),
      album: cleanTagText(metadata.common.album),
      durationSeconds: durationKnown ? duration! : null,
      cover: cover ? { mediaType: cover.mediaType, size: cover.data.length } : null,
    },
    cover,
  };
}

function emptyDetails(): AudioDetails {
  return { title: null, artist: null, album: null, durationSeconds: null, cover: null };
}

/**
 * Audio details in memory, by Nest and path. An entry is reused only while the file's size, mtime
 * and both limits match, and never when it was read under 2s after the file changed: a same-size
 * edit in the same clock tick would hide. Past 200 files or 64 MiB of covers, the least recently
 * used go first. An oversized cover or a failed read isn't kept.
 */
export type AudioDetailsCache = {
  get(key: string): { stamp: string; trusted: boolean; read: AudioDetailsRead } | undefined;
  set(key: string, entry: { stamp: string; trusted: boolean; read: AudioDetailsRead }): void;
  clear(): void;
};

const CACHE_ENTRIES = 200;
const CACHE_COVER_BYTES = 64 * BYTES_PER_MB;

export function createAudioDetailsCache(): AudioDetailsCache {
  type Entry = { stamp: string; trusted: boolean; read: AudioDetailsRead };
  // A Map keeps insertion order, so the first key is the least recently used.
  const entries = new Map<string, Entry>();
  let coverBytes = 0;
  const coverSize = (entry: Entry) => entry.read.cover?.data.length ?? 0;
  const remove = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    coverBytes -= coverSize(entry);
    entries.delete(key);
  };

  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry;
    },
    set(key, entry) {
      remove(key);
      if (coverSize(entry) > CACHE_COVER_BYTES) return;
      entries.set(key, entry);
      coverBytes += coverSize(entry);
      for (const oldest of entries.keys()) {
        if (entries.size <= CACHE_ENTRIES && coverBytes <= CACHE_COVER_BYTES) break;
        remove(oldest);
      }
    },
    clear() {
      entries.clear();
      coverBytes = 0;
    },
  };
}

/**
 * Read at most `limits.readBytes` from the start. Even cache hits reject symlinks and paths
 * outside the Nest.
 */
export async function readAudioDetails(
  nestRoot: string,
  path: string,
  limits: AudioDetailsLimits,
  options: { cache?: AudioDetailsCache; now?: () => number } = {},
): Promise<AudioDetailsRead> {
  if (mediaInfoFor(posix.basename(path)).preview !== "audio") {
    throw new ContentReadError(
      `Content path is not an audio file: "${path}"`,
      "it isn't an audio file",
    );
  }
  const now = options.now ?? Date.now;
  const file = await openNestFile(nestRoot, path);
  try {
    const key = `${nestRoot}\0${path}`;
    const stamp = `${file.revision}|${limits.readBytes}|${limits.coverBytes}`;
    const cached = options.cache?.get(key);
    if (cached?.trusted && cached.stamp === stamp) return cached.read;

    // Judged by when the read starts: a same-size write in the same tick may land while it runs.
    const readAt = now();
    const stream = file.handle.createReadStream({
      start: 0,
      end: Math.max(0, Math.min(file.size, limits.readBytes) - 1),
      autoClose: false,
    });
    const parsed = await parseAudioDetails(stream, { name: file.name, size: file.size }, limits);
    const read = { ...parsed, revision: file.revision };
    const trusted = isStampTrusted(Date.parse(file.modifiedAt), readAt);
    options.cache?.set(key, { stamp, trusted, read });
    return read;
  } finally {
    await file.handle.close();
  }
}

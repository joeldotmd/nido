import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { basename } from "node:path";
import type { Readable } from "node:stream";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { assertSafeParentChain, resolveContentPath } from "./inspect.js";
import { mediaInfoFor } from "./media-types.js";
import { detailsRevision } from "./page-head-cache.js";
import { ContentReadError } from "./read.js";
import { ContentInspectError } from "./types.js";

/** An HTTP-style byte range: `start` to `end` inclusive, or the last `suffixLength` bytes. */
export type ByteRange = { start: number; end?: number } | { suffixLength: number };

export type FileBytes = {
  /** The file's own name, as a download is saved under. */
  name: string;
  mediaType: string;
  size: number;
  modifiedAt: string;
  etag: string;
  /** The range served, inclusive; null for the whole file. */
  range: { start: number; end: number } | null;
  /** The caller reads it to the end or destroys it, which closes the file. */
  stream: Readable;
};

export type FileBytesErrorCode = "invalid-range";

export class FileBytesError extends Error {
  readonly code: FileBytesErrorCode;
  /** The file's size, which a refused range is answered with. */
  readonly size: number;

  constructor(code: FileBytesErrorCode, message: string, size: number) {
    super(message);
    this.name = "FileBytesError";
    this.code = code;
    this.size = size;
  }
}

export type OpenedFile = {
  handle: FileHandle;
  name: string;
  size: number;
  modifiedAt: string;
  /** `size:mtimeNs`, as in listings: changes when the file does. */
  revision: string;
};

// Windows lacks O_NOFOLLOW, so check symlinks with lstat before opening. O_NONBLOCK prevents a
// hang if a FIFO replaces the file after that check.
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/**
 * The caller must close the handle. Refuses paths outside the Nest, symlinks at the path or above
 * it, and anything that isn't a regular file.
 */
export async function openNestFile(nestRoot: string, path: string): Promise<OpenedFile> {
  const resolved = resolveContentPath(nestRoot, path);
  await assertSafeParentChain(nodeFileSystem, resolved.rootPath, resolved.relativePath, path);

  const entry = await nodeFileSystem.stat(resolved.absolutePath);
  if (entry?.kind === "symlink") {
    throw new ContentInspectError("outside-root", `Content path is a symlink: "${path}"`);
  }
  // Opening a FIFO waits for a writer, so anything but a file is refused before opening.
  if (entry && entry.kind !== "file") {
    throw new ContentReadError(`Content path is not a file: "${path}"`, "it isn't a regular file");
  }

  let handle;
  try {
    handle = await open(resolved.absolutePath, OPEN_FLAGS);
  } catch (error) {
    const code = fileErrorCode(error);
    if (code === "ENOENT") {
      throw new ContentInspectError("not-found", `Content path does not exist: "${path}"`);
    }
    // O_NOFOLLOW: the path became a symlink after the check.
    if (code === "ELOOP") {
      throw new ContentInspectError("outside-root", `Content path is a symlink: "${path}"`);
    }
    throw error;
  }

  try {
    const stats = await handle.stat({ bigint: true });
    if (!stats.isFile())
      throw new ContentReadError(
        `Content path is not a file: "${path}"`,
        "it isn't a regular file",
      );
    return {
      handle,
      name: basename(resolved.absolutePath),
      size: Number(stats.size),
      modifiedAt: new Date(Number(stats.mtimeMs)).toISOString(),
      revision: detailsRevision({ size: String(stats.size), mtimeNs: String(stats.mtimeNs) }),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

function resolveRange(range: ByteRange, size: number): { start: number; end: number } {
  const invalid = () =>
    new FileBytesError(
      "invalid-range",
      `Range can't be served from the file's ${size} bytes`,
      size,
    );
  const isOffset = (value: number) => Number.isSafeInteger(value) && value >= 0;
  if ("suffixLength" in range) {
    if (!isOffset(range.suffixLength) || range.suffixLength === 0 || size === 0) throw invalid();
    return { start: Math.max(size - range.suffixLength, 0), end: size - 1 };
  }
  const end = range.end ?? size - 1;
  if (!isOffset(range.start) || !isOffset(end) || end < range.start || range.start >= size) {
    throw invalid();
  }
  // As in HTTP, an end past the file stops at its last byte.
  return { start: range.start, end: Math.min(end, size - 1) };
}

/** A file's bytes as a stream, whole or one range, with what HTTP caching needs. */
export async function openFileBytes(
  nestRoot: string,
  path: string,
  options: { range?: ByteRange } = {},
): Promise<FileBytes> {
  const file = await openNestFile(nestRoot, path);
  let range = null;
  try {
    range = options.range ? resolveRange(options.range, file.size) : null;
  } catch (error) {
    await file.handle.close();
    throw error;
  }
  return {
    name: file.name,
    mediaType: mediaInfoFor(file.name).mediaType,
    size: file.size,
    modifiedAt: file.modifiedAt,
    etag: `"${file.revision}"`,
    range,
    stream: file.handle.createReadStream(range ?? {}),
  };
}

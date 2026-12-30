import type { FileHandle } from "node:fs/promises";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import type { OpenedFile } from "./file-bytes.js";
import { fileToRead } from "./line-read.js";
import { ContentReadError } from "./read.js";
import { ContentInspectError } from "./types.js";

export const MAX_SEARCHED_BYTES = 2 * 1024 * 1024;

/** Treat the file as binary if its first 8 KB contain a zero byte. */
const SNIFF_BYTES = 8192;

const FIRST_READ_BYTES = 65_536;

export type SearchedFile =
  | { kind: "text"; path: string; text: string }
  | { kind: "not-text" }
  | { kind: "left-out" }
  | { kind: "too-large"; path: string; size: number }
  | { kind: "unreadable"; path: string; reason: string };

export type OpenSearchedFile = (rootPath: string, path: string) => Promise<OpenedFile>;

/** Returns null for errors unrelated to the file so the caller can rethrow them. */
function unreadableReason(error: unknown): string | null {
  if (error instanceof ContentReadError) return error.reason;
  if (error instanceof ContentInspectError) {
    return error.code === "not-found" ? "it doesn't exist" : "it's outside the folder or a symlink";
  }
  return fileErrorCode(error) === undefined ? null : plainFileErrorReason(error);
}

/** Read into `buffer` starting at `from`. The file may have shrunk since we checked its size. */
async function fill(handle: FileHandle, buffer: Buffer, from: number, to: number) {
  let at = from;
  while (at < to) {
    const { bytesRead } = await handle.read(buffer, at, to - at, at);
    if (bytesRead === 0) break;
    at += bytesRead;
  }
  return at;
}

/**
 * Invalid UTF-8 sequences become replacement characters. If supplied, `wanted` checks
 * the path to `page.md` when the caller lists a Page folder.
 */
export async function readSearchedFile(
  rootPath: string,
  inputPath: string,
  { open, wanted }: { open: OpenSearchedFile; wanted?: (path: string) => boolean },
): Promise<SearchedFile> {
  let path = inputPath;
  try {
    if (wanted) {
      path = await fileToRead(rootPath, inputPath);
      if (!wanted(path)) return { kind: "left-out" };
    }
    const { handle, size } = await open(rootPath, path);
    try {
      const tooLarge = size > MAX_SEARCHED_BYTES;
      const buffer = Buffer.allocUnsafe(tooLarge ? SNIFF_BYTES : size);
      const first = await fill(handle, buffer, 0, Math.min(buffer.length, FIRST_READ_BYTES));
      // Check for binary data first so large photos and videos don't count as oversized text.
      if (buffer.subarray(0, Math.min(first, SNIFF_BYTES)).includes(0)) return { kind: "not-text" };
      if (tooLarge) return { kind: "too-large", path, size };
      const end = await fill(handle, buffer, first, buffer.length);
      return { kind: "text", path, text: new TextDecoder().decode(buffer.subarray(0, end)) };
    } finally {
      await handle.close();
    }
  } catch (error) {
    const reason = unreadableReason(error);
    if (reason === null) throw error;
    return { kind: "unreadable", path, reason };
  }
}

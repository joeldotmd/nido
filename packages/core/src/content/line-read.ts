import { posix } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { openNestFile, type OpenedFile } from "./file-bytes.js";
import { resolveContentPath } from "./inspect.js";
import { ContentReadError } from "./read.js";

const CHUNK_BYTES = 65_536;
const NEWLINE = 0x0a;
const CARRIAGE_RETURN = 0x0d;

export type ReadLinesOptions = {
  /** Line numbers start at 1. Omit this to allow an empty file. */
  startLine?: number;
  /** Inclusive. Omit it or pass a larger number to read through the last line. */
  endLine?: number;
  /** Counts line endings. The first line keeps its ending even if that alone exceeds the limit. */
  maxBytes?: number;
  /** Excludes the line ending. Longer lines are cut at a UTF-8 character boundary. */
  maxLineBytes?: number;
};

export type LinesRead =
  | {
      kind: "text";
      /** For a page folder, this points to its `page.md`. */
      path: string;
      /** Preserves the original line endings and any byte order mark. */
      text: string;
      startLine: number;
      /** Last line returned, or 0 for an empty file. */
      endLine: number;
      totalLines: number;
      /** First line after the returned range, or null at the end of the file. */
      nextStartLine: number | null;
      /** Line numbers where a byte limit cut the text short. */
      cutLines: number[];
    }
  /** A NUL byte or invalid UTF-8 anywhere in the file makes the whole file binary. */
  | { kind: "binary"; path: string; size: number };

export class LinePastEndError extends Error {
  readonly code = "line-past-end";
  readonly totalLines: number;

  constructor(path: string, startLine: number, totalLines: number) {
    super(`Unable to read line ${startLine} of \`${path}\`. The line count is ${totalLines}.`);
    this.name = "LinePastEndError";
    this.totalLines = totalLines;
  }
}

export class FolderWithoutPageError extends ContentReadError {
  constructor(path: string) {
    super(`The folder \`${path}\` has no page.`, "it has no page");
    this.name = "FolderWithoutPageError";
  }
}

function requirePositive(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
    throw new RangeError(`Unable to read. ${name} (${value}) must be a positive safe integer.`);
  }
}

/** Count every line, but buffer only the requested text. */
class LineCollector {
  readonly #first: number;
  readonly #last: number;
  readonly #maxBytes: number;
  readonly #maxLineBytes: number;
  /** The current line starts at `#lineStart` so we can discard it if it won't fit. */
  #text = Buffer.allocUnsafe(CHUNK_BYTES);
  #lineStart = 0;
  #size = 0;
  /** Includes bytes beyond the buffer limit so we can tell when a line was cut. */
  #lineBytes = 0;
  /** A CR and its following LF can arrive in separate chunks. */
  #lastByte = 0;
  #full = false;
  readonly cutLines: number[] = [];
  totalLines = 0;
  endLine = 0;

  constructor(options: ReadLinesOptions) {
    this.#first = options.startLine ?? 1;
    this.#last = options.endLine ?? Infinity;
    this.#maxBytes = options.maxBytes ?? Infinity;
    this.#maxLineBytes = options.maxLineBytes ?? Infinity;
  }

  add(chunk: Buffer): void {
    let from = 0;
    while (from < chunk.length) {
      const newline = chunk.indexOf(NEWLINE, from);
      const contentEnd = newline === -1 ? chunk.length : newline;
      const to = newline === -1 ? contentEnd : contentEnd + 1;
      if (this.#wanted()) this.#keep(chunk, from, to);
      if (contentEnd > from) this.#lastByte = chunk[contentEnd - 1]!;
      this.#lineBytes += to - from;
      if (newline !== -1) this.#finishLine(true);
      from = to;
    }
  }

  /** Count a final line without a newline, but don't invent one after a trailing newline. */
  finish(): void {
    if (this.#lineBytes > 0) this.#finishLine(false);
  }

  text(): string {
    // `ignoreBOM` keeps the byte order mark in the decoded text.
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
    return decoder.decode(this.#text.subarray(0, this.#size));
  }

  #wanted(): boolean {
    const line = this.totalLines + 1;
    return !this.#full && line >= this.#first && line <= this.#last;
  }

  #keep(chunk: Buffer, from: number, to: number): void {
    // Reserve two extra bytes for a possible CRLF.
    const room = Math.min(this.#maxLineBytes, this.#maxBytes) + 2 - (this.#size - this.#lineStart);
    const count = Math.min(to - from, room);
    if (count <= 0) return;
    if (this.#size + count > this.#text.length) {
      const larger = Buffer.allocUnsafe(Math.max(this.#text.length * 2, this.#size + count));
      this.#text.copy(larger, 0, 0, this.#size);
      this.#text = larger;
    }
    this.#size += chunk.copy(this.#text, this.#size, from, from + count);
  }

  #finishLine(ended: boolean): void {
    if (this.#wanted()) this.#take(ended);
    this.#lineStart = this.#size;
    this.totalLines += 1;
    this.#lineBytes = 0;
    this.#lastByte = 0;
  }

  /**
   * If the first line won't fit, shorten it so the caller can still advance.
   * Leave later lines that exceed the total limit for the next read.
   */
  #take(ended: boolean): void {
    const lineEnd = !ended ? "" : this.#lastByte === CARRIAGE_RETURN ? "\r\n" : "\n";
    const length = this.#lineBytes - lineEnd.length;
    let size = Math.min(length, this.#maxLineBytes);
    if (this.#lineStart + size + lineEnd.length > this.#maxBytes) {
      if (this.endLine > 0) {
        this.#full = true;
        this.#size = this.#lineStart;
        return;
      }
      size = Math.max(0, this.#maxBytes - lineEnd.length);
    }
    this.endLine = this.totalLines + 1;
    if (size === length) return;
    // Back up over UTF-8 continuation bytes to avoid splitting a character.
    while (size > 0 && (this.#text[this.#lineStart + size]! & 0xc0) === 0x80) size -= 1;
    this.#size = this.#lineStart + size;
    this.#size += this.#text.write(lineEnd, this.#size);
    this.cutLines.push(this.endLine);
  }
}

/** For a Page folder, read its `page.md` file. Leave other paths unchanged. */
export async function fileToRead(rootPath: string, inputPath: string): Promise<string> {
  const { relativePath } = resolveContentPath(rootPath, inputPath);
  const pagePath = posix.join(relativePath, "page.md");
  const kindAt = async (path: string) =>
    (await nodeFileSystem.stat(resolveContentPath(rootPath, path).absolutePath))?.kind;
  if ((await kindAt(relativePath)) !== "directory") return relativePath;
  return (await kindAt(pagePath)) === "file" ? pagePath : relativePath;
}

async function openFile(rootPath: string, path: string): Promise<OpenedFile> {
  try {
    return await openNestFile(rootPath, path);
  } catch (error) {
    if (!(error instanceof ContentReadError)) throw error;
    const entry = await nodeFileSystem.stat(resolveContentPath(rootPath, path).absolutePath);
    throw entry?.kind === "directory" ? new FolderWithoutPageError(path) : error;
  }
}

/**
 * Read an inclusive line range, including page properties. Even a short range requires
 * scanning the rest of the file to count lines and detect binary content.
 */
export async function readLines(
  rootPath: string,
  inputPath: string,
  options: ReadLinesOptions = {},
): Promise<LinesRead> {
  requirePositive("startLine", options.startLine);
  requirePositive("endLine", options.endLine);
  requirePositive("maxBytes", options.maxBytes);
  requirePositive("maxLineBytes", options.maxLineBytes);
  const startLine = options.startLine ?? 1;
  if (options.endLine !== undefined && options.endLine < startLine) {
    throw new RangeError(
      `Unable to read lines ${startLine} to ${options.endLine}. Start exceeds end.`,
    );
  }

  const path = await fileToRead(rootPath, inputPath);
  const file = await openFile(rootPath, path);
  const lines = new LineCollector(options);
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
    while (true) {
      const { bytesRead } = await file.handle.read(buffer, 0, CHUNK_BYTES, null);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      if (chunk.includes(0) || !decodes(decoder, chunk)) {
        return { kind: "binary", path, size: file.size };
      }
      lines.add(chunk);
    }
    // Flush the decoder to catch an incomplete UTF-8 character at the end of the file.
    if (!decodes(decoder)) return { kind: "binary", path, size: file.size };
    lines.finish();
  } finally {
    await file.handle.close();
  }

  const { totalLines, endLine, cutLines } = lines;
  // An empty file is valid unless the caller explicitly requested a starting line.
  if (startLine > totalLines && options.startLine !== undefined) {
    throw new LinePastEndError(path, startLine, totalLines);
  }
  return {
    kind: "text",
    path,
    text: lines.text(),
    startLine,
    endLine,
    totalLines,
    nextStartLine: endLine < totalLines ? endLine + 1 : null,
    cutLines,
  };
}

function decodes(decoder: TextDecoder, chunk?: Uint8Array): boolean {
  try {
    decoder.decode(chunk, { stream: chunk !== undefined });
    return true;
  } catch {
    return false;
  }
}

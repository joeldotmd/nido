import { open, type FileHandle } from "node:fs/promises";
import type { ChatsThreadPlaces } from "@nido/core";
import { z } from "zod";
import { ChatsLimits, StepDetailSchema } from "../../contract";
import { appendLines, inOrder, jsonLines, parseVersioned } from "./files";

// The line format is unchanged, so the version stays 1.
export const stepsVersion = 1;

/** A step's response is kept up to this many bytes of UTF-8. */
export const stepResponseMaxBytes = ChatsLimits.stepResponseBytes;

/** One step's details: what the agent asked a tool to do, and what came back. */
export const StepRecordSchema = StepDetailSchema;
export type StepRecord = z.infer<typeof StepRecordSchema>;

/** A step as the engine saves it. The response is cut on the way in. */
export type StepInput = Omit<StepRecord, "responseCut">;

/** One line of `steps.jsonl`. */
const StepLineSchema = z.strictObject({
  version: z.literal(stepsVersion),
  step: StepRecordSchema,
});

const lineStart = `{"version":${stepsVersion},`;
const turnField = '"turnId":"';

/**
 * Look for the exact field that `saveStep` writes. JSON escapes quotes in step text,
 * so a title or request containing the same field can't match.
 */
function turnOfLine(text: string, start: number, end: number): string | null {
  if (!text.startsWith(lineStart, start)) return null;
  const field = text.indexOf(turnField, start);
  if (field === -1 || field >= end) return null;
  const from = field + turnField.length;
  const to = text.indexOf('"', from);
  return to === -1 || to >= end ? null : text.slice(from, to);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Cuts `text` to at most `maxBytes` bytes of UTF-8, never through the middle of a character.
 * `cutBytes` is the full size when it was cut, else null.
 */
export function cutText(text: string, maxBytes: number): { text: string; cutBytes: number | null } {
  // Each character takes at most 3 bytes per JavaScript string unit, so a short text needs no count.
  if (text.length * 3 <= maxBytes) return { text, cutBytes: null };
  const bytes = encoder.encode(text);
  if (bytes.length <= maxBytes) return { text, cutBytes: null };
  let end = maxBytes;
  // Step back over continuation bytes (10xxxxxx) to the start of the character that doesn't fit.
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { text: decoder.decode(bytes.subarray(0, end)), cutBytes: bytes.length };
}

/** Step timestamps near the end of each line help detect file changes. */
const lastBytes = 200;

/** Consecutive lines for one turn. `end` is exclusive and `line` is the first line number. */
type Run = { turnId: string; start: number; end: number; line: number };

/** Skips malformed JSON after an interrupted write. Schema and version errors still throw. */
function parseLine(line: string, where: string): StepRecord | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  return parseVersioned(value, StepLineSchema, stepsVersion, where).step;
}

/** Reads from `start` up to but excluding `end`, stopping early if the file ends. */
async function readBytes(handle: FileHandle, start: number, end: number): Promise<Buffer> {
  const bytes = Buffer.allocUnsafe(Math.max(end - start, 0));
  let length = 0;
  while (length < bytes.length) {
    const { bytesRead } = await handle.read(bytes, length, bytes.length - length, start + length);
    if (bytesRead === 0) break;
    length += bytesRead;
  }
  return bytes.subarray(0, length);
}

/**
 * Tracks where each turn's lines are in `steps.jsonl`. Later reads scan new lines
 * and fetch only the ranges for the requested turns.
 */
export class StepsFile {
  #runs: Run[] = [];
  /** The byte offset after the last newline, the bytes before it, and the number of complete lines. */
  #seen = { end: 0, last: Buffer.alloc(0), lines: 0 };
  #scans: Promise<unknown> = Promise.resolve();
  #skipped = new Set<number>();

  constructor(
    private readonly places: ChatsThreadPlaces,
    /** Called once for each complete line that isn't valid JSON. */
    private readonly onSkipped: (line: number) => void = () => {},
  ) {}

  /**
   * Returns the latest value of each step in the order first saved.
   * Pass `turnIds` to limit the results to those turns.
   */
  async read(turnIds?: ReadonlySet<string>): Promise<StepRecord[]> {
    let handle: FileHandle;
    try {
      handle = await open(this.places.steps, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    try {
      const steps = new Map<string, StepRecord>();
      for (const { start, end, line } of await this.#find(handle, turnIds)) {
        const lines = (await readBytes(handle, start, end)).toString("utf8").split("\n");
        for (const [index, text] of lines.entries()) {
          if (text === "") continue;
          const step = this.#parse(text, line + index);
          // Updating a map entry preserves its original position.
          if (step) steps.set(step.id, step);
        }
      }
      return [...steps.values()];
    } finally {
      await handle.close();
    }
  }

  #parse(text: string, line: number): StepRecord | undefined {
    const step = parseLine(text, `${this.places.steps} line ${line}`);
    if (!step && !this.#skipped.has(line)) {
      this.#skipped.add(line);
      this.onSkipped(line);
    }
    return step;
  }

  /** Runs scans one at a time and merges adjacent ranges for the requested turns. */
  #find(handle: FileHandle, turnIds?: ReadonlySet<string>): Promise<Run[]> {
    const found = this.#scans.then(async () => {
      await this.#scan(handle);
      const joined: Run[] = [];
      for (const run of this.#runs) {
        if (turnIds && !turnIds.has(run.turnId)) continue;
        const last = joined.at(-1);
        if (last?.end === run.start) last.end = run.end;
        else joined.push({ ...run });
      }
      return joined;
    });
    this.#scans = found.catch(() => undefined);
    return found;
  }

  /**
   * Rescan from the start if the saved bytes no longer match. A replacement file can
   * reuse the same inode.
   */
  async #scan(handle: FileHandle): Promise<void> {
    const { size } = await handle.stat();
    const { end: seenEnd, last } = this.#seen;
    let bytes = await readBytes(handle, seenEnd - last.length, size);
    if (bytes.subarray(0, last.length).equals(last)) bytes = bytes.subarray(last.length);
    else {
      this.#runs = [];
      this.#skipped.clear();
      this.#seen = { end: 0, last: Buffer.alloc(0), lines: 0 };
      bytes = await readBytes(handle, 0, size);
    }
    const from = this.#seen.end;
    if (bytes.length === 0) return;
    // One character per byte, so places in the text are places in the file.
    const text = bytes.toString("latin1");
    const added: Run[] = [];
    let { lines } = this.#seen;
    let at = 0;
    // Wait for a newline before indexing a step. The write may still be in progress.
    for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", at)) {
      const start = at;
      at = end + 1;
      lines += 1;
      if (end === start) continue;
      // Parse unrecognized lines so the version check still catches newer formats.
      const turnId =
        turnOfLine(text, start, end) ??
        this.#parse(bytes.toString("utf8", start, end), lines)?.turnId;
      if (turnId === undefined) continue;
      const last = added.at(-1);
      if (last?.turnId === turnId && last.end === from + start) last.end = from + at;
      else {
        // A piece of `text` can keep all of it in memory, so store a copy.
        const copy = Buffer.from(turnId).toString();
        added.push({ turnId: copy, start: from + start, end: from + at, line: lines });
      }
    }
    // Wait for the scan to succeed so the next read retries any line that failed.
    for (const run of added) {
      const last = this.#runs.at(-1);
      if (last?.turnId === run.turnId && last.end === run.start) last.end = run.end;
      else this.#runs.push(run);
    }
    if (at === 0) return;
    // Copy the bytes so the rest of the file isn't kept in memory.
    const kept = Buffer.from(bytes.subarray(Math.max(at - lastBytes, 0), at));
    this.#seen = { end: from + at, last: kept, lines };
  }
}

/** Reuse a `StepsFile` for repeated reads to avoid rescanning the file. */
export function readSteps(
  places: ChatsThreadPlaces,
  turnIds?: ReadonlySet<string>,
): Promise<StepRecord[]> {
  return new StepsFile(places).read(turnIds);
}

/**
 * Appends one line per save. Readers use the last line for each step ID.
 * If the response exceeds `stepResponseMaxBytes`, `responseCut` records its original size in bytes.
 */
export function saveStep(places: ChatsThreadPlaces, input: StepInput): Promise<StepRecord> {
  const response = input.response === null ? null : cutText(input.response, stepResponseMaxBytes);
  const step = StepRecordSchema.parse({
    ...input,
    response: response?.text ?? null,
    responseCut: response?.cutBytes ? { bytes: response.cutBytes } : null,
  });
  return inOrder(places.steps, async () => {
    await appendLines(places.steps, jsonLines([{ version: stepsVersion, step }]));
    return step;
  });
}

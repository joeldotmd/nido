import type { ChatsThreadPlaces } from "@nido/core";
import { z } from "zod";
import { ChatsLimits, StepDetailSchema } from "../../contract";
import { inOrder, jsonLines, readJsonLines, writeTextFile, type WriteOptions } from "./files";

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
function turnOfLine(line: string): string | null {
  const at = line.startsWith(lineStart) ? line.indexOf(turnField) : -1;
  if (at === -1) return null;
  const start = at + turnField.length;
  return line.slice(start, line.indexOf('"', start));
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

/**
 * Returns steps in the order first saved. Pass `turnIds` to skip parsing other turns.
 */
export async function readSteps(
  places: ChatsThreadPlaces,
  turnIds?: ReadonlySet<string>,
): Promise<StepRecord[]> {
  const wanted = (line: string) => {
    if (turnIds === undefined) return true;
    // Parse unrecognized lines so the version check still catches newer formats.
    const turnId = turnOfLine(line);
    return turnId === null || turnIds.has(turnId);
  };
  const lines = await readJsonLines(places.steps, StepLineSchema, stepsVersion, wanted);
  return lines.map(({ step }) => step);
}

/**
 * Saves a step: it replaces the saved step with the same ID, or comes after the others. A response
 * over `stepResponseMaxBytes` is cut, and `responseCut` says so.
 */
export function saveStep(
  places: ChatsThreadPlaces,
  input: StepInput,
  options?: WriteOptions,
): Promise<StepRecord> {
  const response = input.response === null ? null : cutText(input.response, stepResponseMaxBytes);
  const step = StepRecordSchema.parse({
    ...input,
    response: response?.text ?? null,
    responseCut: response?.cutBytes ? { bytes: response.cutBytes } : null,
  });
  return inOrder(places.steps, async () => {
    const steps = await readSteps(places);
    const at = steps.findIndex(({ id }) => id === step.id);
    if (at === -1) steps.push(step);
    else steps[at] = step;
    const lines = steps.map((saved) => ({ version: stepsVersion, step: saved }));
    await writeTextFile(places.steps, jsonLines(lines), options);
    return step;
  });
}

// What an opened step shows: its request as labels and values, and its response as text. The
// screens draw these; the words and the parsing stay here, so the shape can change in one place.
import type { StepDetail } from "../contract";
import { isStepAnswer } from "../contract/guards";
import type { ChatsHost } from "./host";

/** One step's request and response, by its row's ID. */
export async function loadStep(
  host: ChatsHost,
  threadId: string,
  stepId: string,
  signal: AbortSignal,
): Promise<StepDetail> {
  const path = `/chats/threads/${encodeURIComponent(threadId)}/steps/${encodeURIComponent(stepId)}`;
  return (await host.get(path, isStepAnswer, signal)).step;
}

/** One input of a request: its name in plain words, and its value as text. */
export type RequestField = { label: string; value: string };

/**
 * An input's name in plain words: `file_path` and `filePath` are "File path". A command-line flag,
 * like Grep's `-i`, stays as the agent wrote it: one letter isn't a word.
 */
export function plainLabel(name: string): string {
  if (name.startsWith("-")) return name;
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The request's inputs, when the agent sent them as a JSON object, in the agent's order. A value
 * that isn't text is shown as JSON. Null when the request is something else, such as plain text:
 * then it's shown as it is.
 */
export function requestFields(request: string | null): RequestField[] | null {
  if (request === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(request);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  return Object.entries(parsed).map(([name, value]) => ({
    label: plainLabel(name),
    value: typeof value === "string" ? value : JSON.stringify(value, null, 2),
  }));
}

// Terminal control sequences: colors and cursor moves (CSI), and titles and links (OSC).
const controlSequences = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

/** Strip terminal control sequences and the final newline from the response. */
export function responseText(response: string | null): string | null {
  if (response === null) return null;
  return response.replace(controlSequences, "").replace(/\n$/, "");
}

const megabyte = 1_048_576;
const kilobyte = 1_024;

const oneDecimal = (amount: number) => Math.round(amount * 10) / 10;

/**
 * A size as "3.2 MB", "1 MB" or "640 KB", with at most one decimal. A size that rounds to a
 * megabyte or more is in MB, so a cut just under 1 MB reads "1 MB".
 */
export function sizeWords(bytes: number): string {
  const megabytes = oneDecimal(bytes / megabyte);
  return megabytes >= 1 ? `${megabytes} MB` : `${oneDecimal(bytes / kilobyte)} KB`;
}

const encoder = new TextEncoder();

/**
 * The line under a cut response: "Showing the first 1 MB of 3.2 MB." Null when it wasn't cut.
 */
export function cutWords(step: Pick<StepDetail, "response" | "responseCut">): string | null {
  if (step.responseCut === null) return null;
  const shown = encoder.encode(step.response ?? "").length;
  return `Showing the first ${sizeWords(shown)} of ${sizeWords(step.responseCut.bytes)}.`;
}

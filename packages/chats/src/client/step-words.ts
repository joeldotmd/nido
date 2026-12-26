import { type DurationText, formatDuration } from "@nido/core/durations";
import type { TimelineItem } from "../contract";

type StepItem = Extract<TimelineItem, { kind: "step" }>;
type StepKind = StepItem["stepKind"];

/** How a step ended, as its row's mark shows it. */
export type StepMark = "done" | "failed" | "stopped";

/** What a step's row says. */
export type StepWords = {
  /** "Read", or "Reading" while it runs. Null for a kind with no verb: the detail says it all. */
  verb: string | null;
  /** The agent's title, without its own first word when that says the same as `verb`. */
  detail: string;
  /** Null while the step runs or waits. A denied step's row isn't drawn. */
  mark: StepMark | null;
  /** How long it took, once it ended, if that was a second or more. */
  time: DurationText | null;
};

/** A thought's words, which a `think` step shares. */
const thinkVerbs = { done: "Thought", running: "Thinking", same: ["Think", "Thinking", "Thought"] };

/**
 * Each kind's verb once done and while it runs, and the first words an agent puts in its own title
 * that mean the same, such as Claude Code's "Read src/price.ts". A command's title is the command
 * itself, so nothing is taken off it.
 */
const verbs: Partial<Record<StepKind, { done: string; running: string; same: readonly string[] }>> =
  {
    think: thinkVerbs,
    search: { done: "Searched", running: "Searching", same: ["Search", "Find", "Grep", "Glob"] },
    read: { done: "Read", running: "Reading", same: ["Read", "View"] },
    edit: { done: "Edited", running: "Editing", same: ["Edit", "Write", "MultiEdit"] },
    execute: { done: "Ran", running: "Running", same: [] },
    fetch: { done: "Fetched", running: "Fetching", same: ["Fetch", "WebFetch", "Search"] },
  };

const marks: Partial<Record<StepItem["status"], StepMark>> = {
  finished: "done",
  failed: "failed",
  stopped: "stopped",
};

/**
 * `title` without its first word when that word is one of `same`. A title that is only that word,
 * as Claude Code's "Edit" before it names the file, leaves nothing: the verb says it all.
 */
function withoutSameWord(title: string, same: readonly string[]): string {
  const [first, ...rest] = title.split(" ");
  return first !== undefined && same.includes(first) ? rest.join(" ").trim() : title;
}

/** The words of a step whose permission request is open, before the agent's title. */
export const waitingWords = "Waiting for permission";

/**
 * What a step's row says: "Read src/price.ts · 2s", or "Running bun test" while it runs. While its
 * permission request is open it says "Waiting for permission" and the agent's whole title, since
 * nothing has run yet. Claude Code keeps a running step "pending", so "pending" reads as running.
 */
export function stepWords(step: StepItem): StepWords {
  if (step.status === "waiting") {
    return { verb: waitingWords, detail: step.title, mark: null, time: null };
  }
  const mark = marks[step.status] ?? null;
  const verb = verbs[step.stepKind];
  const took =
    mark && step.endedAt !== null ? Date.parse(step.endedAt) - Date.parse(step.startedAt) : 0;
  return {
    verb: verb ? (mark ? verb.done : verb.running) : null,
    detail: verb ? withoutSameWord(step.title, verb.same) : step.title,
    mark,
    time: took >= 1000 ? formatDuration(took) : null,
  };
}

type ThinkingItem = Extract<TimelineItem, { kind: "thinking" }>;

/**
 * What a thought's row says: "Thinking" while the agent thinks, then "Thought" and how long it took,
 * when that was a second or more.
 */
export function thinkingWords(item: ThinkingItem): { verb: string; time: DurationText | null } {
  const { done, running } = thinkVerbs;
  if (item.endedAt === null) return { verb: running, time: null };
  const took = Date.parse(item.endedAt) - Date.parse(item.startedAt);
  return { verb: done, time: took >= 1000 ? formatDuration(took) : null };
}

/**
 * A finished step's line in the transcript, in the row's words: "Ran bun test". A denied step never
 * ran, so its line is the agent's title alone: the record row after it says it was denied.
 */
export function stepLine({
  stepKind,
  title,
  status,
}: Pick<StepItem, "stepKind" | "title" | "status">): string {
  const verb = verbs[stepKind];
  return verb && status !== "denied"
    ? `${verb.done} ${withoutSameWord(title, verb.same)}`.trim()
    : title;
}

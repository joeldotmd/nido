import { type DurationText, formatDuration } from "@nido/core/durations";
import type { Interruption, PendingRequest, TimelineItem, TurnRecord } from "../contract";
import { stepWords, waitingWords } from "./step-words";
import type { ChatTimeline } from "./timeline";

type StepItem = Extract<TimelineItem, { kind: "step" }>;

/** The current activity label and the timestamp used by its timer. */
export type ChatStatus = {
  words: string;
  /** Server timestamp when the current activity began, or `null` to hide it. */
  since: string | null;
  /** Freezes the displayed time without changing the start time. */
  held?: boolean;
};

/** The status shown for each kind of request that needs an answer. */
export const waitingStatusWords = {
  permission: waitingWords,
  question: "Waiting for your answer",
  plan: "Waiting for plan approval",
} as const satisfies Record<PendingRequest["kind"] | "question" | "plan", string>;

/** A step that hasn't ended. Claude Code keeps a running step "pending". */
const isUnderway = (item: TimelineItem): item is StepItem =>
  item.kind === "step" &&
  (item.status === "running" || item.status === "pending" || item.status === "waiting");

/**
 * What the status line says while the chat's agent works, from what the chat already holds, or
 * null when it isn't working. In order:
 *
 * - a request waits in the dock: "Waiting for permission";
 * - a step runs: its words, as `stepStatusWords` says them;
 * - thinking still comes in: "Thinking";
 * - reply text arrived last: "Writing";
 * - a step or thinking ended last: "Thinking", as the agent works out what's next;
 * - nothing arrived yet: "Starting Claude Code", named by `agentName`.
 *
 * `since` is when that started: the request's, the step's or the thinking's start, else when the
 * last step or thinking ended, else when the turn started. It comes from the server, so the timer
 * keeps counting across a reload.
 */
export function chatStatus(
  { head, turns, items, requests }: Pick<ChatTimeline, "head" | "turns" | "items" | "requests">,
  agentName: (turnId: string) => string,
): ChatStatus | null {
  if (head?.state !== "running" && head?.state !== "waiting") return null;
  const turn = turns.findLast(({ status }) => status === "running" || status === "waiting");
  if (turn === undefined) return null;
  const request = requests.find(({ turnId }) => turnId === turn.id);
  if (request !== undefined) {
    return { words: waitingStatusWords[request.kind], since: request.openedAt };
  }
  const own = items.filter(({ turnId }) => turnId === turn.id);
  const running = own.filter(isUnderway).at(-1);
  if (running !== undefined) {
    return { words: stepStatusWords(running), since: running.startedAt };
  }
  const thinking = own.findLast((item) => item.kind === "thinking" && item.endedAt === null);
  if (thinking?.kind === "thinking") return { words: "Thinking", since: thinking.startedAt };
  const last = own.findLast((item) => item.kind !== "message");
  if (last === undefined) {
    return { words: `Starting ${agentName(turn.id)}`, since: turn.startedAt };
  }
  const since = lastEnd(own) ?? turn.startedAt;
  if (last.kind === "reply-text") return { words: "Writing", since };
  return { words: "Thinking", since };
}

/**
 * The app already warns when the server is unreachable. Reserve "Reconnecting…" for a
 * chat that loses live updates while the server still responds. When a chat opens mid-reply,
 * the thread can report `working` before the stream delivers the turn that supplies the status.
 */
export function connectionStatus(
  status: ChatStatus | null,
  {
    working,
    serverDown,
    streamDown,
  }: { working: boolean; serverDown: boolean; streamDown: boolean },
): ChatStatus | null {
  if (serverDown) return status && { ...status, held: true };
  if (streamDown && (working || status !== null)) return { words: "Reconnecting…", since: null };
  return status;
}

/** When the turn's last step or thinking ended, or null if none has. */
function lastEnd(items: readonly TimelineItem[]): string | null {
  let latest: string | null = null;
  for (const item of items) {
    if ((item.kind === "step" || item.kind === "thinking") && item.endedAt !== null) {
      if (latest === null || Date.parse(item.endedAt) > Date.parse(latest)) latest = item.endedAt;
    }
  }
  return latest;
}

/** Look for a test command or script name among the command's words. */
function runsTests(command: string): boolean {
  return command
    .split(/\s+/)
    .some((word) => /^(?:tests?|pytest|jest|vitest|mocha)(?::\S*)?$/.test(word));
}

/**
 * What Claude Code's adapter puts in a title before it knows the path or the command: "Read File"
 * and "Terminal". They show for a moment, until the real title arrives, so they aren't named.
 */
const placeholders: Partial<Record<StepItem["stepKind"], string>> = {
  read: "File",
  execute: "Terminal",
};

/** The last part of a path: `login.ts` from `src/auth/login.ts`. Text with spaces stays whole. */
function fileName(detail: string): string {
  if (/\s/.test(detail)) return detail;
  return detail.split(/[/\\]/).findLast((part) => part !== "") ?? detail;
}

/**
 * A running step's status words, shorter than its row's, since the line names one thing:
 * "Reading login.ts", "Editing login.ts", "Searching the code", "Running tests" or "Running" and
 * the command. A "think" step says "Thinking" when its title says no more, else its title, as a
 * kind with no verb does.
 */
export function stepStatusWords(step: StepItem): string {
  const words = stepWords({ ...step, status: "running" });
  const { verb } = words;
  const detail = placeholders[step.stepKind] === words.detail ? "" : words.detail;
  switch (step.stepKind) {
    case "think":
      // The agent's own reasoning comes as a thinking item. A running "think" step is a tool,
      // such as a subagent ("Explore the auth code") or "Compact conversation", so it says its
      // title, unless the title only says it's thinking.
      return detail === "" ? "Thinking" : step.title;
    case "search":
      return "Searching the code";
    case "read":
    case "edit":
      return detail === "" ? (verb ?? step.title) : `${verb} ${fileName(detail)}`;
    case "execute":
      if (detail === "") return "Running";
      return runsTests(detail) ? "Running tests" : `Running ${detail}`;
    default:
      return verb ? `${verb} ${detail}`.trim() : step.title;
  }
}

/**
 * Announce a complete reply or read the line explaining why it ended early.
 * Return null when there's nothing to announce, including errors shown in a separate row.
 */
export function repliedWords(
  turn: Pick<TurnRecord, "id" | "status" | "stopReason" | "interruption"> | undefined,
  agentName: (turnId: string) => string,
): string | null {
  if (!turn) return null;
  const name = agentName(turn.id);
  const end = replyEnd(turn, name);
  if (end) return end.words;
  return turn.status === "finished" ? `${name} replied` : null;
}

/** ACP's stop reasons for a reply the agent cut at its own limit. */
const limitReasons: readonly (string | null)[] = ["max_tokens", "max_turn_requests"];

/**
 * The server and screens count a reply cut short by the agent's own limit as ending early,
 * even if its status is `finished`. The server also checks the queue and turn order.
 */
export function canRetry({
  status,
  endedAt,
  stopReason,
}: Pick<TurnRecord, "status" | "endedAt" | "stopReason">): boolean {
  return endedAt !== null && (status !== "finished" || limitReasons.includes(stopReason));
}

/** The icon and text for the line under a reply that ended early. */
export type ReplyEnd = { icon: "stopped" | "refused"; words: string };

function interruptedWords(interruption: Interruption | undefined, agentName: string): string {
  const words: Record<Interruption, string> = {
    "server-restarted": "The server restarted.",
    "agent-stopped": `${agentName} stopped unexpectedly.`,
  };
  // A page that is still open after an update can get a cause it doesn't know.
  return (interruption && words[interruption]) ?? "Reply interrupted.";
}

/**
 * Returns the line explaining why a reply ended early, or null for a complete reply or a turn
 * still running or waiting. Failed replies get no line because their error row explains why.
 */
export function replyEnd(
  { status, stopReason, interruption }: Pick<TurnRecord, "status" | "stopReason" | "interruption">,
  agentName: string,
): ReplyEnd | null {
  switch (status) {
    case "stopped":
      return { icon: "stopped", words: "Stopped" };
    case "interrupted":
      return { icon: "stopped", words: interruptedWords(interruption, agentName) };
    case "refused":
      return { icon: "refused", words: "Request refused. Try again." };
    case "finished":
      // A turn still ends as "finished" when the agent hits its output limit. Check the stop reason.
      return limitReasons.includes(stopReason)
        ? {
            icon: "stopped",
            words: `Output limit reached. Try asking ${agentName} to continue.`,
          }
        : null;
    // Nothing sets the separate "limit" status for usage limits yet.
    default:
      return null;
  }
}

/** The status line's timer at `now`: whole seconds since `since`, as a timer counts ("0s", "12s"). */
export function statusTime(since: string, now: number): DurationText {
  return formatDuration(Math.floor((now - Date.parse(since)) / 1000) * 1000);
}

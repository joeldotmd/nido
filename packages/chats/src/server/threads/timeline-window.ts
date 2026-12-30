import {
  ChatsLimits,
  type ChatsEvent,
  type PendingRequest,
  type TimelineItem,
  type TimelineQuery,
  type TimelineWindow,
  type TurnRecord,
} from "../../contract";
import { rowId } from "../index/records";
import type { StepRecord } from "../thread-state/steps";
import type { Transcript, TranscriptTurn } from "../transcript/format";

type ThinkingItem = Extract<TimelineItem, { kind: "thinking" }>;

/** A chat as it is at one moment: its transcript, and the live events of the turn that runs. */
export type ChatMoment = {
  transcript: Transcript;
  /** The events the chat keeps for the turn that runs, oldest first. */
  events: readonly ChatsEvent[];
  /** The chat's last event number. */
  seq: number;
};

/** Row and thought IDs both start with the turn ID. */
export const turnIdOf = (itemId: string) => itemId.split(":")[0] ?? "";

/**
 * Selects turns that could appear in the window before we load their steps.
 * Live events supply the current turn. `older` is true if earlier turns remain.
 */
export function windowTurns(
  { transcript, events }: ChatMoment,
  { before, limit }: TimelineQuery,
): { turns: TranscriptTurn[]; older: boolean } {
  const live = events.find((event) => event.type === "turn")?.turn.id;
  const turns = transcript.turns.filter(({ record }) => record.id !== live);
  const last =
    before === undefined
      ? turns.length - 1
      : turns.findLastIndex(({ record }) => record.id === turnIdOf(before));
  // Include the turn containing `before`, but count it as empty. The cursor may be its first row.
  let start = before === undefined ? last + 1 : last;
  for (let rows = 0; start > 0 && rows < limit;) {
    start -= 1;
    rows += turns[start]?.rows.length ?? 0;
  }
  start = Math.max(start, 0);
  return { turns: turns.slice(start, last + 1), older: start > 0 };
}

/**
 * Returns rows newest first. The transcript may contain only part of the live turn,
 * so `seq` lets the stream replay that turn from its first event.
 * Only turns from `windowTurns` need saved steps. They supply step details and
 * thoughts, which have no transcript rows.
 */
export function timelineWindow(
  moment: ChatMoment,
  steps: readonly StepRecord[],
  query: TimelineQuery,
): Omit<TimelineWindow, "start"> {
  const { events, seq } = moment;
  const { before, limit } = query;
  const live = events.find((event) => event.type === "turn");
  const { turns, older: olderTurns } = windowTurns(moment, query);
  const byId = new Map(steps.map((step) => [step.id, step]));
  const thoughts = thoughtsByTurn(steps);
  const newestFirst = turns
    .flatMap((turn) => placeThoughts(turnItems(turn, byId), thoughts.get(turn.record.id) ?? []))
    .reverse();
  const start = before === undefined ? 0 : newestFirst.findIndex(({ id }) => id === before) + 1;
  // An unknown `before` gives an empty window: the browser holds items this chat no longer has.
  const items = before !== undefined && start === 0 ? [] : newestFirst.slice(start, start + limit);
  const older = newestFirst.slice(start + items.length);
  // Only the oldest reply can extend past the limit. Its list keeps the row where the agent
  // first sent it, so append the list if that row falls outside the window.
  const cutTurn = items.at(-1)?.turnId;
  const cutList = older.find(({ kind, turnId }) => kind === "plan" && turnId === cutTurn);
  const shown = new Set(items.map(({ turnId }) => turnId));
  // A retry stopped before anything arrived has no rows. Include it with the nearest
  // turn above it that has rows so its status survives a reload.
  const reached = turns.filter(({ record, rows }, at) => {
    if (rows.length > 0) return shown.has(record.id);
    const above = turns.slice(0, at).findLast((turn) => turn.rows.length > 0);
    return above !== undefined && shown.has(above.record.id);
  });
  return {
    items: cutList ? [...items, cutList] : items,
    turns: reached.slice(-ChatsLimits.windowItems).map(({ record }) => turnRecord(record)),
    requests: openRequests(events),
    hasMore: items.length > 0 && (olderTurns || older.length > 0),
    seq: live ? live.seq - 1 : seq,
  };
}

/** The turn's rows as timeline items, with the IDs the transcript reader gives them. */
function turnItems(
  { record, rows }: TranscriptTurn,
  steps: ReadonlyMap<string, StepRecord>,
): TimelineItem[] {
  return rows.map((row, place): TimelineItem => {
    const base = { id: rowId(record.id, place), turnId: record.id };
    switch (row.kind) {
      case "message":
        return { ...base, kind: "message", text: row.text, sentAt: record.startedAt };
      case "reply-text":
        return { ...base, kind: "reply-text", text: row.text };
      case "record":
        return {
          ...base,
          kind: "record",
          answer: row.answer,
          title: row.title,
          endedTurn: row.endedTurn,
        };
      case "event":
        return { ...base, kind: "event", text: row.text };
      case "notice":
        return { ...base, kind: "notice", tone: row.tone, text: row.text };
      case "plan":
        return { ...base, kind: "plan", entries: row.entries };
      case "step": {
        const step = steps.get(base.id);
        return {
          ...base,
          kind: "step",
          stepKind: step?.kind ?? "other",
          // The transcript's line has the row's verb in front ("Ran bun test"); the saved step
          // has the agent's own title, which the row's words come from, as they do live.
          title: step?.title ?? row.title,
          status: step?.status ?? (record.endedAt === null ? "running" : "finished"),
          startedAt: step?.startedAt ?? record.startedAt,
          // Without its details, the step's own times aren't known, so it shows no time.
          endedAt: step ? step.endedAt : record.endedAt === null ? null : record.startedAt,
        };
      }
    }
  });
}

/** A saved thought, and the step row it came after: null when it came before every step. */
type Thought = { item: ThinkingItem; after: string | null };

/**
 * Each turn's thoughts, from the saved `think` steps. `steps.jsonl` keeps the order steps were
 * first saved in: a step when it starts, a thought when it ends, so each thought comes after the
 * step saved before it. The agent thinks at the start of each part of its reply, after the user's
 * message or a step's result and before that part's text, so that is where it goes back.
 */
function thoughtsByTurn(steps: readonly StepRecord[]): Map<string, Thought[]> {
  const byTurn = new Map<string, Thought[]>();
  const lastStep = new Map<string, string>();
  for (const step of steps) {
    // A tool call can be a `think` step too, such as Claude Code's to-do list, a task or a
    // subagent: its row is in the transcript. Only a thought's ID is its turn's, then `thinking-`.
    if (step.kind !== "think" || !step.id.startsWith(`${step.turnId}:thinking-`)) {
      lastStep.set(step.turnId, step.id);
      continue;
    }
    const thoughts = byTurn.get(step.turnId) ?? [];
    thoughts.push({
      item: {
        id: step.id,
        turnId: step.turnId,
        kind: "thinking",
        text: step.response ?? "",
        startedAt: step.startedAt,
        endedAt: step.endedAt,
      },
      after: lastStep.get(step.turnId) ?? null,
    });
    byTurn.set(step.turnId, thoughts);
  }
  return byTurn;
}

/**
 * Initial thoughts follow the message or come first on a retry. Later thoughts follow
 * their step, or go at the end if the transcript lacks that step.
 */
function placeThoughts(items: TimelineItem[], thoughts: readonly Thought[]): TimelineItem[] {
  if (thoughts.length === 0) return items;
  const placed: TimelineItem[] = [];
  const left = [...thoughts];
  const take = (after: string | null) => {
    for (let at = 0; at < left.length;) {
      if (left[at]?.after === after) placed.push(...left.splice(at, 1).map(({ item }) => item));
      else at += 1;
    }
  };
  if (items[0]?.kind !== "message") take(null);
  for (const item of items) {
    placed.push(item);
    if (item.kind === "message") take(null);
    else if (item.kind === "step") take(item.id);
  }
  placed.push(...left.map(({ item }) => item));
  return placed;
}

/** The turn as the timeline's answer carries it. Checkpoints stay on the server. */
function turnRecord(record: TranscriptTurn["record"]): TurnRecord {
  return { ...record, checkpointBefore: null, checkpointAfter: null, agentFiles: [] };
}

/** The requests the live events opened and haven't closed. */
export function openRequests(events: readonly ChatsEvent[]): PendingRequest[] {
  const open = new Map<string, PendingRequest>();
  for (const event of events) {
    if (event.type === "request") open.set(event.request.id, event.request);
    if (event.type === "request-closed") open.delete(event.requestId);
  }
  return [...open.values()];
}

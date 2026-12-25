import type {
  ChatsEvent,
  PendingRequest,
  TimelineItem,
  TimelineQuery,
  TimelineWindow,
  TurnRecord,
} from "../../contract";
import { rowId } from "../index/records";
import type { StepRecord } from "../thread-state/steps";
import type { Transcript, TranscriptTurn } from "../transcript/format";

/** A chat as it is at one moment: its transcript, and the live events of the turn that runs. */
export type ChatMoment = {
  transcript: Transcript;
  /** The events the chat keeps for the turn that runs, oldest first. */
  events: readonly ChatsEvent[];
  /** The chat's last event number. */
  seq: number;
};

/**
 * A window of the chat's timeline, newest first. The turn the live events hold is left out, and
 * `seq` is the number just before its first event, so the stream after `seq` gives that whole turn:
 * the transcript has only part of it, written at the end of each step. Steps take their kind,
 * title, status and times from `steps`, the thread state's `steps.jsonl`.
 */
export function timelineWindow(
  { transcript, events, seq }: ChatMoment,
  steps: readonly StepRecord[],
  { before, limit }: TimelineQuery,
): TimelineWindow {
  const live = events.find((event) => event.type === "turn");
  const turns = transcript.turns.filter(({ record }) => record.id !== live?.turn.id);
  const byId = new Map(steps.map((step) => [step.id, step]));
  const newestFirst = turns.flatMap((turn) => turnItems(turn, byId)).reverse();
  const start = before === undefined ? 0 : newestFirst.findIndex(({ id }) => id === before) + 1;
  // An unknown `before` gives an empty window: the browser holds items this chat no longer has.
  const items = before !== undefined && start === 0 ? [] : newestFirst.slice(start, start + limit);
  const shown = new Set(items.map(({ turnId }) => turnId));
  return {
    items,
    turns: turns
      .filter(({ record }) => shown.has(record.id))
      .map(({ record }) => turnRecord(record)),
    requests: openRequests(events),
    hasMore: items.length > 0 && start + items.length < newestFirst.length,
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

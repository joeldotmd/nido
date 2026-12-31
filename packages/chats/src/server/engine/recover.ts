import { stepLine } from "../../client/step-words";
import type { ChatsEvent, ThreadState, TimelineItem, TurnStatus } from "../../contract";
import { rowId } from "../index/records";
import type { Transcript, TranscriptRow, TranscriptTurn } from "../transcript/format";

type ReplyRow = Exclude<TranscriptRow, { kind: "message" }>;

/** Whether the turn has no end marker yet. */
export const isOpenTurn = (turn: TranscriptTurn | undefined): turn is TranscriptTurn =>
  turn?.record.status === "running" || turn?.record.status === "waiting";

/**
 * The transcript with its last turn running again when it has no end marker. The transcript's
 * reader shows such a turn as interrupted with no end time, but only the engine can end it.
 */
export function withOpenTurn(transcript: Transcript): Transcript {
  const last = transcript.turns.at(-1);
  if (last?.record.status !== "interrupted" || last.record.endedAt !== null) return transcript;
  return {
    ...transcript,
    turns: [
      ...transcript.turns.slice(0, -1),
      { ...last, record: { ...last.record, status: "running" } },
    ],
  };
}

/**
 * The chat may reopen hours after the engine stopped. Estimate when the turn ended from
 * the last saved event, or use the start time if no events remain.
 */
export function stoppedAt(startedAt: string, savedAt: Date | null): string {
  const started = Date.parse(startedAt);
  const saved = Math.min(savedAt?.getTime() ?? started, Date.now());
  return new Date(Math.max(started, saved)).toISOString();
}

/**
 * The reply's rows that a stopped engine saved only as live events, after the rows the transcript
 * already has. Rows keep their places, so the transcript gives them the IDs the events had. Keep only
 * the latest version of the list. Omit thoughts because they have no transcript rows.
 */
export function arrivedRows(turn: TranscriptTurn, events: readonly ChatsEvent[]): ReplyRow[] {
  const items = new Map<string, TimelineItem>();
  const texts = new Map<string, string>();
  for (const event of events) {
    if (event.type === "item" && event.item.turnId === turn.record.id) {
      items.set(event.item.id, event.item);
    } else if (event.type === "text") {
      texts.set(event.itemId, (texts.get(event.itemId) ?? "") + event.append);
    }
  }
  const rows: ReplyRow[] = [];
  for (let place = turn.rows.length; items.has(rowId(turn.record.id, place)); place += 1) {
    const id = rowId(turn.record.id, place);
    const item = items.get(id);
    if (item?.kind === "reply-text") rows.push({ kind: "reply-text", text: texts.get(id) ?? "" });
    else if (item?.kind === "step") {
      rows.push({ kind: "step", title: stepLine(item) });
    } else if (item?.kind === "record") {
      const { answer, title, endedTurn } = item;
      rows.push({ kind: "record", answer, title, endedTurn });
    } else if (item?.kind === "event") rows.push({ kind: "event", text: item.text });
    else if (item?.kind === "notice")
      rows.push({ kind: "notice", tone: item.tone, text: item.text });
    else if (item?.kind === "plan") rows.push({ kind: "plan", entries: item.entries });
    else break;
  }
  return rows;
}

/**
 * The engine can stop between a list update and the next transcript write. Return the
 * last update for an existing list row. `arrivedRows` handles lists with no saved row.
 */
export function newerList(
  turn: TranscriptTurn,
  events: readonly ChatsEvent[],
): Extract<TranscriptRow, { kind: "plan" }>["entries"] | null {
  let entries: Extract<TranscriptRow, { kind: "plan" }>["entries"] | null = null;
  for (const event of events) {
    if (event.type !== "item" || event.item.kind !== "plan") continue;
    if (event.item.turnId !== turn.record.id) continue;
    const place = turn.rows.findIndex((_, at) => rowId(turn.record.id, at) === event.item.id);
    if (turn.rows[place]?.kind === "plan") entries = event.item.entries;
  }
  return entries;
}

/** Derives the thread state from the last turn when no live state is available. */
export function stateOf(status: TurnStatus | null): ThreadState {
  return status === "running" ||
    status === "waiting" ||
    status === "interrupted" ||
    status === "failed"
    ? status
    : "idle";
}

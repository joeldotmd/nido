import { stepLine } from "../../client/step-words";
import type { ChatsEvent, TimelineItem } from "../../contract";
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
 * The reply's rows that a stopped engine saved only as live events, after the rows the transcript
 * already has. Rows keep their places, so the transcript gives them the IDs the events had.
 * Thinking and the plan aren't transcript rows, so they're left out.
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
    else break;
  }
  return rows;
}

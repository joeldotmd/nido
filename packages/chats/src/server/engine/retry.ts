import { canRetry } from "../../client/status-words";
import type { TranscriptTurn } from "../transcript/format";
import { allSaved, type MessageContent } from "./message-files";

/** Follow `retryOf` to the turn with the message. A missing turn or a cycle yields null. */
export function messageOf(
  turns: readonly TranscriptTurn[],
  turn: TranscriptTurn | undefined,
): MessageContent | null {
  let holder = turn;
  const seen = new Set<string>();
  while (holder?.record.retryOf !== undefined && !seen.has(holder.record.id)) {
    seen.add(holder.record.id);
    const { retryOf } = holder.record;
    holder = turns.find(({ record }) => record.id === retryOf);
  }
  const message = holder?.rows[0];
  if (message?.kind !== "message") return null;
  return { text: message.text, ...(message.files && { files: message.files }) };
}

/** Retry requires a saved copy of every attached file. */
export function retryMessage(
  turns: readonly TranscriptTurn[],
  turnId: string,
): MessageContent | null {
  const last = turns.at(-1);
  if (last?.record.id !== turnId || !canRetry(last.record)) return null;
  const message = messageOf(turns, last);
  return message && allSaved(message) ? message : null;
}

/**
 * Skip consecutive unanswered attempts at this message when deciding whether a new session
 * needs to read the transcript. Notices and events alone give the agent no reply to read.
 */
export function nothingToHandOff(
  turns: readonly TranscriptTurn[],
  turnId: string,
): ReadonlySet<string> {
  const attempts = new Set<string>();
  let turn = turns.find(({ record }) => record.id === turnId);
  while (turn?.record.retryOf !== undefined && !attempts.has(turn.record.retryOf)) {
    const { retryOf } = turn.record;
    turn = turns.find(({ record }) => record.id === retryOf);
    const answered = turn?.rows.some(
      ({ kind }) => kind !== "message" && kind !== "notice" && kind !== "event",
    );
    if (turn && !answered) attempts.add(turn.record.id);
    else break;
  }
  return attempts;
}

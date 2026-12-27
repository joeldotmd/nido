import { canRetry } from "../../client/status-words";
import type { TranscriptTurn } from "../transcript/format";

/** Follow `retryOf` to the turn with the message. A missing turn or a cycle yields null. */
export function messageOf(
  turns: readonly TranscriptTurn[],
  turn: TranscriptTurn | undefined,
): string | null {
  let holder = turn;
  const seen = new Set<string>();
  while (holder?.record.retryOf !== undefined && !seen.has(holder.record.id)) {
    seen.add(holder.record.id);
    const { retryOf } = holder.record;
    holder = turns.find(({ record }) => record.id === retryOf);
  }
  const message = holder?.rows[0];
  return message?.kind === "message" ? message.text : null;
}

export function retryMessage(turns: readonly TranscriptTurn[], turnId: string): string | null {
  const last = turns.at(-1);
  if (last?.record.id !== turnId || !canRetry(last.record)) return null;
  return messageOf(turns, last);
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

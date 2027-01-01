import { ChatsLimits, type WaitingMessage } from "../../contract";
import type { ThreadStateFile } from "../thread-state/state";

/**
 * The stored queue also holds messages due to start immediately and retries.
 * Neither belongs in the head's waiting list. A retry reuses an earlier message.
 */
export function waitingMessages({
  queue,
  sent,
}: Pick<ThreadStateFile, "queue" | "sent">): WaitingMessage[] {
  return queue
    .filter((message) => !startsAtOnce(message, sent))
    .map(({ key, turnId, text, files }) => {
      const start = firstCharacters(text, ChatsLimits.waitingTextChars);
      return {
        key,
        turnId,
        text: start,
        cut: start.length < text.length,
        ...(files && { files: files.map(({ id: _, size: _size, ...shown }) => shown) }),
      };
    });
}

/** Retries and messages sent with nothing ahead of them never appear as waiting. */
export function startsAtOnce(
  { key, retryOf }: ThreadStateFile["queue"][number],
  sent: ThreadStateFile["sent"],
): boolean {
  return retryOf !== undefined || sent.some((each) => each.key === key && !each.queued);
}

/**
 * Moves one message to the front of the waiting list without reordering the others.
 * Messages that start at once and turns already starting in `taken` stay ahead of the list.
 */
export function movedFirst(
  { queue, sent }: Pick<ThreadStateFile, "queue" | "sent">,
  turnId: string,
  taken: ReadonlySet<string>,
): ThreadStateFile["queue"] {
  const inFront = (message: ThreadStateFile["queue"][number]) =>
    taken.has(message.turnId) || startsAtOnce(message, sent);
  const waiting = queue.filter((message) => !inFront(message));
  return [
    ...queue.filter(inFront),
    ...waiting.filter((message) => message.turnId === turnId),
    ...waiting.filter((message) => message.turnId !== turnId),
  ];
}

function firstCharacters(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const splitsPair = /[\uD800-\uDBFF]/.test(text.charAt(limit - 1));
  return text.slice(0, splitsPair ? limit - 1 : limit);
}

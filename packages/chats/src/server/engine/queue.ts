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
  const atOnce = new Set(sent.flatMap(({ key, queued }) => (queued ? [] : [key])));
  return queue
    .filter(({ key, retryOf }) => retryOf === undefined && !atOnce.has(key))
    .map(({ key, turnId, text }) => {
      const start = firstCharacters(text, ChatsLimits.waitingTextChars);
      return { key, turnId, text: start, cut: start.length < text.length };
    });
}

function firstCharacters(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const splitsPair = /[\uD800-\uDBFF]/.test(text.charAt(limit - 1));
  return text.slice(0, splitsPair ? limit - 1 : limit);
}

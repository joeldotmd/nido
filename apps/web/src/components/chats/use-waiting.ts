import {
  takeBackMessage,
  waitingText,
  type ChatsHost,
  type ChatTimeline,
} from "@nido/chats/client";
import type { WaitingMessage } from "@nido/chats/contract";
import { reasonOf, type UndoState } from "@nido/chats/screens";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ApiError } from "@/api/api-client";
import type { useDraft } from "./use-draft";

/** Allow up to four retries for Undo send, with 15s of waiting in total. */
const REPEAT_AFTER_MS = [1000, 2000, 4000, 8000];

/**
 * The service may have removed the message before the connection dropped. Retry only
 * connection failures so the service can return the saved text.
 */
async function untilAnswered<T>(ask: () => Promise<T>): Promise<T> {
  for (const wait of REPEAT_AFTER_MS) {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof ApiError) || error.kind !== "unreachable") throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return ask();
}

/**
 * Track pending Undo send requests by `<chat>/<key>` outside the hook. Switching tabs can
 * unmount the chat, and a second request could restore the same text twice.
 */
const onTheirWay = new Set<string>();

/**
 * The service can remove a message even if every Undo send response is lost. Keep the full text
 * in memory by `<chat>/<key>` until we know the outcome or the page reloads. Restore it to the
 * box if the message leaves the queue without its turn starting.
 */
const unsure = new Map<string, WaitingMessage>();

/** Clears the record of pending requests and saved messages between tests. */
export function resetUndos(): void {
  onTheirWay.clear();
  unsure.clear();
}

/** Lists messages still waiting and handles Copy message and Undo send. */
export function useWaiting(
  host: ChatsHost,
  chatId: string,
  timeline: ChatTimeline | null,
  draft: ReturnType<typeof useDraft>,
  boxRef: RefObject<HTMLTextAreaElement | null>,
) {
  // The draft may change while Undo send waits for the server.
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  });
  const [undos, setUndos] = useState<ReadonlyMap<string, UndoState>>(new Map());
  const setUndo = (key: string, state: UndoState | null) =>
    setUndos((before) => {
      const next = new Map(before);
      if (state === null) next.delete(key);
      else next.set(key, state);
      return next;
    });
  const waiting = timeline?.head?.waiting ?? [];
  // Hide the waiting bubble if the sent message arrives before the updated head.
  const started = new Set(timeline?.items.map(({ turnId }) => turnId));
  const restore = (text: string) => {
    const box = latest.current;
    box.append(box.text === "" ? text : `\n\n${text}`);
  };
  useEffect(() => {
    if (!timeline?.head || timeline.stale) return;
    for (const [undo, { key, turnId, text }] of unsure) {
      if (undo !== `${chatId}/${key}` || onTheirWay.has(undo)) continue;
      if (waiting.some((message) => message.key === key)) continue;
      unsure.delete(undo);
      setUndo(key, null);
      if (!started.has(turnId) && !timeline.turns.some(({ id }) => id === turnId)) restore(text);
    }
  });
  const loadText = async ({ key }: WaitingMessage) => (await waitingText(host, chatId, key)).text;
  return {
    messages: waiting.filter(({ turnId }) => !started.has(turnId)),
    undos,
    loadText,
    onUndo: (message: WaitingMessage) => {
      const { key } = message;
      const undo = `${chatId}/${key}`;
      if (onTheirWay.has(undo)) return;
      onTheirWay.add(undo);
      setUndo(key, { failure: null });
      const takeBack = async () => {
        // Fetch the full text for previews before asking the service to remove the message.
        if (!unsure.has(undo)) {
          const text = message.cut ? await untilAnswered(() => loadText(message)) : message.text;
          unsure.set(undo, { ...message, text });
        }
        return untilAnswered(() => takeBackMessage(host, chatId, key));
      };
      takeBack()
        .finally(() => onTheirWay.delete(undo))
        .then(
          ({ text }) => {
            unsure.delete(undo);
            setUndo(key, null);
            restore(text);
            boxRef.current?.focus();
          },
          // Keep the draft unchanged if the service rejects the request or retries run out.
          (error: unknown) => {
            // message-not-waiting means the turn has started, so discard the saved text.
            if (error instanceof ApiError && error.code === "message-not-waiting") {
              unsure.delete(undo);
            }
            setUndo(key, { failure: reasonOf(error) });
          },
        );
    },
  };
}

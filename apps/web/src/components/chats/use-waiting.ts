import {
  takeBackMessage,
  waitingText,
  type ChatsHost,
  type ChatTimeline,
} from "@nido/chats/client";
import type { WaitingMessage } from "@nido/chats/contract";
import { useEffect, useRef, type RefObject } from "react";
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
  // Hide the waiting bubble if the sent message arrives before the updated head.
  const started = new Set(timeline?.items.map(({ turnId }) => turnId));
  return {
    messages: timeline?.head?.waiting?.filter(({ turnId }) => !started.has(turnId)) ?? [],
    loadText: async ({ key }: WaitingMessage) => (await waitingText(host, chatId, key)).text,
    onUndo: ({ key }: WaitingMessage) => {
      untilAnswered(() => takeBackMessage(host, chatId, key)).then(
        ({ text }) => {
          const box = latest.current;
          box.append(box.text === "" ? text : `\n\n${text}`);
          boxRef.current?.focus();
        },
        // Keep the draft unchanged if the service rejects the request or retries run out.
        () => {},
      );
    },
  };
}

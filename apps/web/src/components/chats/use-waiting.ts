import {
  takeBackMessage,
  waitingText,
  type ChatsHost,
  type ChatTimeline,
} from "@nido/chats/client";
import type { WaitingMessage } from "@nido/chats/contract";
import { useEffect, useRef, type RefObject } from "react";
import type { useDraft } from "./use-draft";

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
      takeBackMessage(host, chatId, key).then(
        ({ text }) => {
          const box = latest.current;
          box.append(box.text === "" ? text : `\n\n${text}`);
          boxRef.current?.focus();
        },
        // Leave the draft alone if the message is gone or the response never arrives.
        () => {},
      );
    },
  };
}

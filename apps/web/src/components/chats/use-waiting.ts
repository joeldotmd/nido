import {
  sendMessageNow,
  takeBackMessage,
  waitingText,
  type ChatsHost,
  type ChatTimeline,
} from "@nido/chats/client";
import type { Attachment, WaitingMessage } from "@nido/chats/contract";
import { reasonOf, type UndoState } from "@nido/chats/screens";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ApiError } from "@/api/api-client";
import { releaseSentPictures, sentPictures, type useDraft } from "./use-draft";
import type { useOutbox } from "./use-outbox";

/** Retry Undo send and Send now up to four times over 15s. */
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
 * The service can remove a message even if every Undo send response is lost. Keep the full message
 * in memory by `<chat>/<key>` until we know the outcome or the page reloads. Restore it to the
 * box if the message leaves the queue without its turn starting.
 */
type FullMessage = Pick<WaitingMessage, "key" | "turnId" | "text"> & {
  files?: readonly Attachment[];
};
const unsure = new Map<string, FullMessage>();

/** Clears the record of pending requests and saved messages between tests. */
export function resetUndos(): void {
  onTheirWay.clear();
  unsure.clear();
}

/**
 * Lists the server's waiting messages first, then local messages.
 * Handles Copy message, Undo send, and Send now.
 */
export function useWaiting(
  host: ChatsHost,
  chatId: string,
  timeline: ChatTimeline | null,
  draft: ReturnType<typeof useDraft>,
  boxRef: RefObject<HTMLTextAreaElement | null>,
  outbox: ReturnType<typeof useOutbox>,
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
  const restore = ({ text, files = [] }: Pick<FullMessage, "text" | "files">) => {
    const box = latest.current;
    box.addFiles(files);
    if (text === "") return;
    box.append(box.text === "" ? text : `\n\n${text}`);
  };
  useEffect(() => {
    if (!timeline?.head || timeline.stale) return;
    for (const [undo, message] of unsure) {
      const { key, turnId } = message;
      if (undo !== `${chatId}/${key}` || onTheirWay.has(undo)) continue;
      if (waiting.some((each) => each.key === key)) continue;
      unsure.delete(undo);
      setUndo(key, null);
      if (!started.has(turnId) && !timeline.turns.some(({ id }) => id === turnId)) restore(message);
    }
  });
  useEffect(() => {
    if (!timeline?.head || timeline.stale) return;
    const undoing = [...onTheirWay, ...unsure.keys()]
      .filter((undo) => undo.startsWith(`${chatId}/`))
      .map((undo) => undo.slice(chatId.length + 1));
    releaseSentPictures(chatId, new Set([...waiting.map(({ key }) => key), ...undoing]));
  });
  const loadText = async ({ key }: WaitingMessage) => (await waitingText(host, chatId, key)).text;
  // A lost response can leave the same message in both lists. Show it once.
  const unsent = outbox.messages.filter(({ key }) => !waiting.some((each) => each.key === key));
  const allUndos = new Map(undos);
  for (const { key, failure } of unsent) {
    if (failure !== null || key === outbox.sending) allUndos.set(key, { failure });
  }
  return {
    messages: [
      ...waiting.filter(({ turnId }) => !started.has(turnId)),
      ...unsent.map(({ key, text }) => ({ key, turnId: "", text, cut: false })),
    ],
    unsent: new Set(unsent.map(({ key }) => key)),
    undos: allUndos,
    pictures: sentPictures,
    loadText,
    onSendNow: ({ key }: WaitingMessage) => {
      // The service stops only this reply, so a late or repeated request can't stop the next one.
      const running = timeline?.turns.findLast(({ endedAt }) => endedAt === null)?.id ?? null;
      // Clear the previous error unless Undo send is still pending.
      if (!onTheirWay.has(`${chatId}/${key}`)) setUndo(key, null);
      // The link disappears with the bubble. Move keyboard focus to the message box.
      // Focusing it after a tap would open the phone's keyboard.
      if (document.activeElement?.matches(":focus-visible")) boxRef.current?.focus();
      untilAnswered(() => sendMessageNow(host, chatId, key, running)).catch((error: unknown) =>
        setUndo(key, { failure: reasonOf(error) }),
      );
    },
    onUndo: (message: WaitingMessage) => {
      const { key } = message;
      const kept = unsent.some((each) => each.key === key);
      // Remove any local copy so the outbox won't resend the message.
      outbox.remove(key);
      if (kept) {
        restore({ text: message.text });
        boxRef.current?.focus();
        return;
      }
      const undo = `${chatId}/${key}`;
      if (onTheirWay.has(undo)) return;
      onTheirWay.add(undo);
      setUndo(key, { failure: null });
      const takeBack = async () => {
        // The queue can shorten text and omits upload IDs. Fetch the full message before removing it.
        if (!unsure.has(undo)) {
          const { turnId, text, cut, files } = message;
          const full =
            cut || files ? await untilAnswered(() => waitingText(host, chatId, key)) : { text };
          unsure.set(undo, { key, turnId, ...full });
        }
        return untilAnswered(() => takeBackMessage(host, chatId, key));
      };
      takeBack()
        .finally(() => onTheirWay.delete(undo))
        .then(
          (answer) => {
            unsure.delete(undo);
            setUndo(key, null);
            restore(answer);
            boxRef.current?.focus();
          },
          // Keep the draft unchanged if the service rejects the request or retries run out.
          (error: unknown) => {
            setUndo(key, { failure: reasonOf(error) });
          },
        );
    },
  };
}

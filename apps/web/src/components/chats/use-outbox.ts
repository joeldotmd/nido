import {
  createOutbox,
  isUnsentMessages,
  sendMessage,
  type ChatsHost,
  type Outbox,
  type UnsentMessage,
} from "@nido/chats/client";
import type { SendMessageAnswer, SendMessageBody } from "@nido/chats/contract";
import { reasonOf } from "@nido/chats/screens";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ApiError } from "@/api/api-client";
import { apiConnection } from "@/api/api-connection";
import { readStored, removeStored, writeStored } from "@/lib/browser-storage";
import { useWorkspace } from "../nido/workspace-context";
import { useChatsHost } from "./screens-host";
import { rememberSent } from "./sent-messages";

const STORAGE_PREFIX = "nido.chatOutbox.";
const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/** Keep one outbox per Nest so messages can still go out after the chat closes. */
const outboxes = new Map<string, Outbox>();

function outboxOf(nestId: string): Outbox {
  const known = outboxes.get(nestId);
  if (known) return known;
  const key = STORAGE_PREFIX + nestId;
  const read = () => readStored(key, isUnsentMessages) ?? [];
  const outbox = createOutbox({
    read,
    write(messages) {
      if (messages.length === 0) removeStored(key);
      else writeStored(key, messages);
      return read().length === messages.length;
    },
  });
  outboxes.set(nestId, outbox);
  return outbox;
}

/** Simulate a reload in tests by clearing only what's in memory. */
export function resetOutboxes(): void {
  outboxes.clear();
}

/**
 * Retry only if the server didn't respond or returned a server error. Retrying a refusal
 * could send a message long after the user gave up on it.
 */
const refusal = (error: unknown): string | null =>
  error instanceof ApiError && (error.kind === "unreachable" || error.kind === "server")
    ? null
    : reasonOf(error);

const send = async (host: ChatsHost, chatId: string, body: SendMessageBody) => {
  const answer = await sendMessage(host, chatId, body);
  rememberSent(answer);
  return answer;
};

const flush = (outbox: Outbox, host: ChatsHost) =>
  outbox.flush(({ chatId, key, text }) => send(host, chatId, { key, text }), refusal);

const useMessages = (outbox: Outbox) =>
  useSyncExternalStore(outbox.subscribe, () => outbox.messages());

/** Returns this chat's unsent messages and actions to send or remove them. */
export function useOutbox(nestId: string, host: ChatsHost, chatId: string) {
  const outbox = outboxOf(nestId);
  const all = useMessages(outbox);
  const sending = useSyncExternalStore(outbox.subscribe, () => outbox.sending());
  const actions = useMemo(
    () => ({
      /**
       * If the server doesn't respond, save text-only messages in the browser to send
       * later. Reject if the browser can't save the message or another error occurs.
       * To keep messages in order, try to send older messages waiting in this chat
       * before sending a message with files.
       * If sending files fails, reject. The text and files stay in the box,
       * and the error appears below it.
       */
      async send(body: SendMessageBody): Promise<SendMessageAnswer | undefined> {
        const { key, text, files } = body;
        const message = { chatId, key, text };
        // Queue new messages behind earlier ones in the same chat.
        const others = outbox.messages();
        if (others.some((each) => each.chatId === chatId && each.failure === null)) {
          if (files) await flush(outbox, host);
          else if (outbox.add(message)) return void flush(outbox, host);
        }
        try {
          return await send(host, chatId, body);
        } catch (error) {
          const lost = error instanceof ApiError && error.kind === "unreachable";
          if (!lost || files || !outbox.add(message)) throw error;
          return undefined;
        }
      },
      remove: (key: string) => outbox.remove(key),
    }),
    [outbox, host, chatId],
  );
  return { messages: all.filter((each) => each.chatId === chatId), sending, ...actions };
}

/** Sends the open Nest's waiting messages once the server answers again, on any page. */
export function OutboxSender() {
  const { nest } = useWorkspace();
  const host = useChatsHost(nest.id);
  const outbox = outboxOf(nest.id);
  const waiting = useMessages(outbox).some(({ failure }) => failure === null);

  useEffect(() => {
    const onStorage = ({ key }: StorageEvent) => {
      if (key === null || key === STORAGE_PREFIX + nest.id) outbox.reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [nest.id, outbox]);

  useEffect(() => {
    if (!waiting) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retryMs = FIRST_RETRY_MS;
    let trying = false;
    // True if the last failed send started while the connection was live.
    let onlySendFails = false;
    const attempt = () => {
      if (trying) return;
      trying = true;
      clearTimeout(timer);
      const wasLive = apiConnection.getState() === "live";
      void flush(outbox, host).then((done) => {
        trying = false;
        if (done || closed) return;
        onlySendFails = wasLive;
        // A send can fail while streams stay open, so we still need a timer.
        timer = setTimeout(attempt, retryMs);
        retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
      });
    };
    // A failed send marks the server unreachable. If it was already live when the send
    // started, keep the delay so other responses cannot trigger a retry loop.
    const unsubscribe = apiConnection.subscribe(() => {
      if (apiConnection.getState() === "live" && !onlySendFails) attempt();
    });
    const onOnline = () => {
      retryMs = FIRST_RETRY_MS;
      attempt();
    };
    window.addEventListener("online", onOnline);
    attempt();
    return () => {
      closed = true;
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("online", onOnline);
    };
  }, [waiting, outbox, host]);
  return null;
}

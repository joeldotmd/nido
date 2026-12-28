import {
  createOutbox,
  isUnsentMessages,
  sendMessage,
  type ChatsHost,
  type Outbox,
  type UnsentMessage,
} from "@nido/chats/client";
import { reasonOf } from "@nido/chats/screens";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ApiError } from "@/api/api-client";
import { apiConnection } from "@/api/api-connection";
import { readStored, removeStored, writeStored } from "@/lib/browser-storage";
import { useWorkspace } from "../nido/workspace-context";
import { useChatsHost } from "./screens-host";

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

const flush = (outbox: Outbox, host: ChatsHost) =>
  outbox.flush(({ chatId, key, text }) => sendMessage(host, chatId, key, text), refusal);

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
       * Save the message if the server doesn't respond. Reject on other errors or if
       * the browser can't save it.
       */
      async send({ key, text }: Pick<UnsentMessage, "key" | "text">): Promise<void> {
        const message = { chatId, key, text };
        // Queue new messages behind earlier ones in the same chat.
        const others = outbox.messages();
        if (others.some((each) => each.chatId === chatId && each.failure === null)) {
          if (outbox.add(message)) return void flush(outbox, host);
        }
        try {
          await sendMessage(host, chatId, key, text);
        } catch (error) {
          const lost = error instanceof ApiError && error.kind === "unreachable";
          if (!lost || !outbox.add(message)) throw error;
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
    const attempt = () => {
      clearTimeout(timer);
      void flush(outbox, host).then((done) => {
        clearTimeout(timer);
        if (done || closed) return;
        // Retry on a timer too. A request can fail while the streams stay open.
        timer = setTimeout(attempt, retryMs);
        retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
      });
    };
    const soon = () => {
      retryMs = FIRST_RETRY_MS;
      attempt();
    };
    const unsubscribe = apiConnection.subscribe(() => {
      if (apiConnection.getState() === "live") soon();
    });
    window.addEventListener("online", soon);
    attempt();
    return () => {
      closed = true;
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("online", soon);
    };
  }, [waiting, outbox, host]);
  return null;
}

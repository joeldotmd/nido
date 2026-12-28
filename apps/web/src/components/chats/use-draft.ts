import { joinWords, newMessageKey } from "@nido/chats/client";
import { isRecord } from "@nido/ui";
import { useMemo, useSyncExternalStore } from "react";
import { readStored, removeStored, writeStored } from "@/lib/browser-storage";

type Message = { key: string; text: string };

/**
 * `tried` keeps the last pending or failed message. For a new chat, `to` records the folder
 * and agent choice at the time of that attempt.
 */
type Draft = { text: string; tried: (Message & { to: string }) | null };

const empty: Draft = { text: "", tried: null };

// Switching tabs can unmount the chat while a send is pending. Keep drafts outside the
// component so the response can still update the right draft.
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();

const STORAGE_PREFIX = "nido.chatDraft.";

const isDraft = (value: unknown): value is Draft =>
  isRecord(value) &&
  typeof value.text === "string" &&
  (value.tried === null ||
    (isRecord(value.tried) &&
      typeof value.tried.key === "string" &&
      typeof value.tried.text === "string" &&
      typeof value.tried.to === "string"));

/** Cache each draft so repeated reads return the same object until the draft changes. */
function read(id: string): Draft {
  const known = drafts.get(id);
  if (known) return known;
  const draft = readStored(STORAGE_PREFIX + id, isDraft) ?? empty;
  drafts.set(id, draft);
  return draft;
}

function write(id: string, draft: Draft): void {
  drafts.set(id, draft);
  store(id, draft);
  notify();
}

function store(id: string, draft: Draft): void {
  // Keep the exact text and last send attempt in memory. A blank message can't be sent,
  // so there's no draft to restore after a reload.
  if (draft.text.trim() === "") removeStored(STORAGE_PREFIX + id);
  else writeStored(STORAGE_PREFIX + id, draft);
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** Discard cached drafts when another window changes them. A null key means it cleared storage. */
function onStorage({ key }: StorageEvent): void {
  if (key === null) drafts.clear();
  else if (key.startsWith(STORAGE_PREFIX)) drafts.delete(key.slice(STORAGE_PREFIX.length));
  else return;
  notify();
}

function subscribe(listener: () => void): () => void {
  // Keep listening even when no chat is open. Another window can still edit a cached draft.
  window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Simulate a reload in tests by clearing only the drafts in memory. */
export function resetDrafts(): void {
  drafts.clear();
  notify();
}

/** All New chat tabs in a Nest share one draft key. */
export const newChatDraft = (nestId: string) => `${nestId}:new`;

/**
 * Pass the chat ID or the result of `newChatDraft()` for a new chat.
 * Local storage keeps drafts across reloads and shares them with other windows.
 * Drafts containing only whitespace stay in memory.
 * If the browser blocks storage, drafts last only until the page reloads.
 */
export function useDraft(id: string) {
  const { text } = useSyncExternalStore(subscribe, () => read(id));
  const actions = useMemo(
    () => ({
      setText: (next: string) => write(id, { ...read(id), text: next }),
      /** Include any spaces or line breaks in `more`. */
      append: (more: string) => write(id, { ...read(id), text: read(id).text + more }),
      /** Read the latest draft because transcription can finish after the chat closes. */
      appendWords: (words: string) =>
        write(id, { ...read(id), text: joinWords(read(id).text, words) }),
      /** Save the words only in local storage so appendWords adds them just once in memory. */
      saveWith: (words: string) =>
        store(id, { ...read(id), text: joinWords(read(id).text, words) }),
      clear: () => write(id, empty),
      /**
       * Clear the draft on success only if the text still matches what we sent.
       * Reuse the key only when both the text and `to` match. That lets the server recognize
       * a retry even if the first response was lost.
       */
      async send<Answer>(deliver: (message: Message) => Promise<Answer>, to = ""): Promise<Answer> {
        const { text: sent, tried } = read(id);
        const same = tried?.text === sent && tried.to === to;
        const message = { key: same ? tried.key : newMessageKey(), text: sent };
        write(id, { text: sent, tried: { ...message, to } });
        const answer = await deliver(message);
        const now = read(id);
        write(id, {
          text: now.text === sent ? "" : now.text,
          tried: now.tried?.key === message.key ? null : now.tried,
        });
        return answer;
      },
    }),
    [id],
  );
  return { text, ...actions };
}

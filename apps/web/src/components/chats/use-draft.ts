import { newMessageKey } from "@nido/chats/client";
import { useMemo, useSyncExternalStore } from "react";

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

const read = (id: string) => drafts.get(id) ?? empty;

function write(id: string, draft: Draft): void {
  if (draft.text === "" && draft.tried === null) drafts.delete(id);
  else drafts.set(id, draft);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Clears all drafts between tests. */
export function resetDrafts(): void {
  drafts.clear();
  for (const listener of listeners) listener();
}

/** All New chat tabs in a Nest share one draft key. */
export const newChatDraft = (nestId: string) => `${nestId}:new`;

/**
 * Use the chat's ID or `newChatDraft()` for a new chat. Unsent text survives tab switches
 * until the page reloads.
 */
export function useDraft(id: string) {
  const { text } = useSyncExternalStore(subscribe, () => read(id));
  const actions = useMemo(
    () => ({
      setText: (next: string) => write(id, { ...read(id), text: next }),
      /** Include any spaces or line breaks in `more`. */
      append: (more: string) => write(id, { ...read(id), text: read(id).text + more }),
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

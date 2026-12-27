import {
  changeChat,
  currentModel,
  loadChatOptions,
  type ChatsHost,
  type ModelChoice,
} from "@nido/chats/client";
import type { AgentChoice, RecentChoice, ThreadHead } from "@nido/chats/contract";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { chatOptionsKey } from "@/api/chats-queries";

/**
 * Show the latest choice immediately and save changes in order. The server reports the
 * saved choice in `next`. Await `saved()` before sending each message. If the save fails,
 * `error` gives the reason and any message waiting for that save stays unsent.
 * Later messages use the last saved choice.
 */
export function useChatChoice(
  host: ChatsHost,
  nestId: string,
  chatId: string,
  head: ThreadHead | null,
) {
  const next = head?.next ?? null;
  // A turn can change the available models and effort levels. The turn count lets us
  // reload the list even when the whole turn happens between renders.
  const { data } = useQuery({
    queryKey: [...chatOptionsKey(nestId, chatId), head?.turns, head?.state] as const,
    queryFn: ({ signal }) => loadChatOptions(host, chatId, signal),
    enabled: head !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 0,
  });

  // Use the local choice until a server event updates `next`.
  const [picked, setPicked] = useState<{ over: AgentChoice | null; choice: ModelChoice } | null>(
    null,
  );
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const [error, setError] = useState<unknown>(null);
  const choose = ({ model, effort }: ModelChoice) => {
    setError(null);
    const pick = { over: next, choice: { model, effort } };
    setPicked(pick);
    const save = saving.current
      .catch(() => {})
      .then(() => changeChat(host, chatId, { model, effort }));
    saving.current = save;
    save.catch((reason: unknown) => {
      // Ignore an earlier failure so it can't undo a newer choice.
      if (saving.current !== save) return;
      saving.current = Promise.resolve();
      setPicked(null);
      setError(reason);
    });
  };
  const current = picked !== null && picked.over === next ? picked.choice : next;
  // If the agent drops the chosen model, show its defaults now and save them before sending.
  const gone =
    current !== null &&
    current.model !== null &&
    data !== undefined &&
    data.models.length > 0 &&
    currentModel(data, current.model)?.id !== current.model;
  const choice: RecentChoice | null = next &&
    current && {
      agent: next.agent,
      model: gone ? null : current.model,
      effort: gone ? null : current.effort,
    };
  const saved = async () => {
    if (gone) choose({ model: null, effort: null });
    await saving.current;
    setError(null);
  };
  return { options: data ?? null, choice, choose, saved, error };
}

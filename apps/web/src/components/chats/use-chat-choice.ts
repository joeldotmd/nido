import { changeChat, loadChatOptions, type ChatsHost, type ModelChoice } from "@nido/chats/client";
import type { AgentChoice, RecentChoice, ThreadHead } from "@nido/chats/contract";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { chatOptionsKey } from "@/api/chats-queries";

/**
 * Show the latest choice immediately and save changes in order. The server reports the
 * saved choice in `next`. Await `saved()` before sending so a failed save blocks that send.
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
  const choose = ({ model, effort }: ModelChoice) => {
    const pick = { over: next, choice: { model, effort } };
    setPicked(pick);
    const save = saving.current
      .catch(() => {})
      .then(() => changeChat(host, chatId, { model, effort }));
    saving.current = save;
    save.catch(() => setPicked((latest) => (latest === pick ? null : latest)));
  };
  const saved = async () => {
    const last = saving.current;
    try {
      await last;
    } catch (error) {
      // Report the failure once so a retry can use the last saved choice.
      if (saving.current === last) saving.current = Promise.resolve();
      throw error;
    }
  };
  const current = picked !== null && picked.over === next ? picked.choice : next;
  const choice: RecentChoice | null = next &&
    current && { agent: next.agent, model: current.model, effort: current.effort };
  return { options: data ?? null, choice, choose, saved };
}

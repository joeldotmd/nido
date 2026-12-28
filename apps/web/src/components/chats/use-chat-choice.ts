import {
  changeChat,
  currentModel,
  loadChatOptions,
  type ChatsHost,
  type ModelChoice,
} from "@nido/chats/client";
import type { AgentChoice, RecentChoice, ThreadHead } from "@nido/chats/contract";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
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

  // An update for an earlier choice can arrive while the latest choice is saving.
  // Keep showing the latest choice until `next` changes after the save.
  const [picked, setPicked] = useState<{
    choice: ModelChoice;
    /** The value of `next` when the save finished, or "saving" while it's pending. */
    over: AgentChoice | null | "saving";
  } | null>(null);
  const latestNext = useRef(next);
  useEffect(() => {
    latestNext.current = next;
  });
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const [error, setError] = useState<unknown>(null);
  const choose = ({ model, effort }: ModelChoice) => {
    setError(null);
    const choice = { model, effort };
    setPicked({ choice, over: "saving" });
    const save = saving.current.catch(() => {}).then(() => changeChat(host, chatId, choice));
    saving.current = save;
    // Only the latest save can confirm the choice or roll it back.
    save.then(
      () => {
        if (saving.current === save) setPicked({ choice, over: latestNext.current });
      },
      (reason: unknown) => {
        if (saving.current !== save) return;
        saving.current = Promise.resolve();
        setPicked(null);
        setError(reason);
      },
    );
  };
  const current =
    picked !== null && (picked.over === "saving" || picked.over === next) ? picked.choice : next;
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

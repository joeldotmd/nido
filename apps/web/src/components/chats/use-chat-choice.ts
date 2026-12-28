import {
  changeChat,
  changeChatMode,
  currentMode,
  currentModel,
  loadChatOptions,
  type ChatsHost,
  type ModelChoice,
} from "@nido/chats/client";
import type { AgentChoice, AgentMode, RecentChoice, ThreadHead } from "@nido/chats/contract";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type RefObject } from "react";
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
  // A turn can change the available models, effort levels, and modes. The turn count lets us
  // reload the list even when the whole turn happens between renders.
  const { data } = useQuery({
    queryKey: [...chatOptionsKey(nestId, chatId), head?.turns, head?.state] as const,
    queryFn: ({ signal }) => loadChatOptions(host, chatId, signal),
    enabled: head !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 0,
  });

  const [error, setError] = useState<unknown>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const model = usePicked<ModelChoice>(next, queue, setError);
  const picked = usePicked<string>(next, queue, setError);
  const choose = ({ model: id, effort }: ModelChoice) => {
    const choice = { model: id, effort };
    model.pick(choice, () => changeChat(host, chatId, choice));
  };
  const chooseMode = ({ id }: AgentMode, allow: boolean) =>
    picked.pick(id, () => changeChatMode(host, chatId, id, allow));
  const current = model.picked ?? next;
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
    await Promise.all([model.saved(), picked.saved()]);
    setError(null);
  };
  const mode = data ? currentMode(data, picked.picked ?? next?.mode ?? null) : null;
  // The button changes immediately. Keep the warning until the server saves the safer mode.
  const risky =
    mode?.risky ||
    (picked.saving && data !== undefined && currentMode(data, next?.mode ?? null)?.risky);
  return {
    options: data ?? null,
    choice,
    choose,
    mode,
    risky: risky === true,
    chooseMode,
    saved,
    error,
  };
}

/**
 * Model and mode changes share a queue so they save in order. Each keeps its own
 * pending choice so a failed save rolls back only that setting.
 */
function usePicked<Choice>(
  next: AgentChoice | null,
  queue: RefObject<Promise<unknown>>,
  setError: (error: unknown) => void,
) {
  // An update for an earlier choice can arrive while the latest choice is saving.
  // Keep showing the latest choice until `next` changes after the save.
  const [picked, setPicked] = useState<{
    choice: Choice;
    /** The value of `next` when the save finished, or "saving" while it's pending. */
    over: AgentChoice | null | "saving";
  } | null>(null);
  const latestNext = useRef(next);
  useEffect(() => {
    latestNext.current = next;
  });
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const pick = (choice: Choice, change: () => Promise<unknown>) => {
    setError(null);
    setPicked({ choice, over: "saving" });
    const save = queue.current.catch(() => {}).then(change);
    queue.current = save;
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
  const shows = picked !== null && (picked.over === "saving" || picked.over === next);
  return {
    picked: shows ? picked.choice : null,
    /** True while the latest choice is queued or waiting for the server. */
    saving: picked?.over === "saving",
    pick,
    saved: () => saving.current,
  };
}

import { Dictation, microphoneProblem, openMicrophone } from "@nido/chats/client";
import { isDictatedText, isDictationStarted } from "@nido/chats/contract/guards";
import type { BoxDictation } from "@nido/chats/screens";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { apiSend, apiSendBytes } from "@/api/api-client";
import { useSpeech } from "@/api/chats-queries";

const dictations = "/v1/chats/speech/dictations";

/**
 * Each draft has its own dictation outside React state. It can finish transcribing
 * after the chat closes.
 */
function createDictation(append: (words: string) => void) {
  const listeners = new Set<() => void>();
  const dictation = new Dictation({
    transport: {
      start: () => apiSend("POST", dictations, {}, isDictationStarted),
      sound: (id, sound) => apiSendBytes(`${dictations}/${id}/sound`, sound, isDictatedText),
      finish: (id) => apiSend("POST", `${dictations}/${id}/finish`, {}, isDictatedText),
      cancel: (id) => apiSend("DELETE", `${dictations}/${id}`, {}, isDictatedText),
    },
    microphoneProblem,
    openMicrophone,
    onEnd: append,
    onChange: () => {
      for (const listener of listeners) listener();
    },
  });
  return {
    dictation,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    level: () => dictation.level(),
    start: () => void dictation.start(),
    finish: () => dictation.stop(),
    discard: () => dictation.cancel(),
  };
}

/** Keep the controls available until dictation ends even if the model list changes. */
export function useDictation(append: (words: string) => void): BoxDictation | null {
  const installed = useSpeech().data?.inUse != null;
  const { dictation, subscribe, ...actions } = useMemo(() => createDictation(append), [append]);
  const state = useSyncExternalStore(subscribe, () => dictation.state);
  useEffect(() => {
    // When the chat closes or the tab changes, stop the mic and keep the last words.
    return () => void dictation.stop();
  }, [dictation]);
  return installed || state.phase !== "idle" ? { state, ...actions } : null;
}

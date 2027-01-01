import { Dictation, microphoneProblem, openMicrophone } from "@nido/chats/client";
import { isDictatedText, isDictationStarted } from "@nido/chats/contract/guards";
import type { BoxDictation } from "@nido/chats/screens";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { apiSend, apiSendBytes } from "@/api/api-client";
import { speechModel, useSpeech } from "@/api/chats-queries";
import { useSpeechInstallActions, useSpeechInstallProgress } from "@/api/speech-installs";
import { useOpenSettingsWindow } from "@/components/settings/settings-window-context";
import type { useDraft } from "./use-draft";

const dictations = "/v1/chats/speech/dictations";

type Draft = Pick<ReturnType<typeof useDraft>, "appendWords" | "saveWith">;

/**
 * Each draft has its own dictation outside React state. It can finish transcribing
 * after the chat closes.
 */
function createDictation({ appendWords, saveWith }: Draft) {
  const listeners = new Set<() => void>();
  let saved = "";
  const dictation = new Dictation({
    transport: {
      start: () => apiSend("POST", dictations, {}, isDictationStarted),
      sound: (id, sound) => apiSendBytes(`${dictations}/${id}/sound`, sound, isDictatedText),
      finish: (id) => apiSend("POST", `${dictations}/${id}/finish`, {}, isDictatedText),
      cancel: (id) => apiSend("DELETE", `${dictations}/${id}`, {}, isDictatedText),
    },
    microphoneProblem,
    openMicrophone,
    onEnd: appendWords,
    onChange: ({ text }) => {
      // Save words as they arrive in case the page reloads during dictation.
      if (text !== saved) saveWith((saved = text));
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
export function useDictation({ appendWords, saveWith }: Draft): BoxDictation | null {
  const speech = useSpeech().data;
  const inUse = speech?.inUse ?? null;
  const installed = inUse !== null;
  const model = speech?.supported ? speechModel(speech) : null;
  const progressOf = useSpeechInstallProgress();
  const progress = model ? progressOf(model.id) : null;
  const installs = useSpeechInstallActions();
  const openSettings = useOpenSettingsWindow();
  const [failedUse, setFailedUse] = useState<{ error: unknown; inUse: string | null } | null>(null);
  const [installOpen, setInstallOpen] = useState(false);
  // The error no longer applies once another model is in use, even if Settings switched it.
  if (failedUse && failedUse.inUse !== inUse) setFailedUse(null);
  // Close the card once dictation works and the ready message has cleared.
  if (installOpen && installed && progress?.kind === "none") setInstallOpen(false);
  const { dictation, subscribe, ...actions } = useMemo(
    () => createDictation({ appendWords, saveWith }),
    [appendWords, saveWith],
  );
  const state = useSyncExternalStore(subscribe, () => dictation.state);
  useEffect(() => {
    // When the chat closes or the tab changes, stop the mic and keep the last words.
    return () => void dictation.stop();
  }, [dictation]);
  if (!installed && model === null && state.phase === "idle") return null;
  return {
    state,
    ...actions,
    start: () => {
      setFailedUse(null);
      // Show any microphone problem the page can detect before offering a large download.
      if (installed || microphoneProblem() !== null) actions.start();
      else setInstallOpen((open) => !open);
    },
    install:
      installOpen && model && progress
        ? {
            model,
            progress,
            onInstall: () => installs.install(model),
            onCancel: () => installs.cancel(model.id),
          }
        : null,
    models:
      speech?.inUse == null
        ? null
        : {
            installed: speech.models.filter((each) => each.state === "installed"),
            inUse: speech.inUse,
            onUse: (id) => {
              setFailedUse(null);
              installs.use(id).catch((error: unknown) => setFailedUse({ error, inUse }));
            },
            onSettings: () => openSettings({ category: "chats", section: "chats.dictation" }),
            error: failedUse?.error ?? null,
          },
  };
}

import { speechProgressFrom, type SpeechInstallProgress } from "@nido/chats/client";
import type { SpeechInstallEvent, SpeechModel } from "@nido/chats/contract";
import { isSpeechAnswer } from "@nido/chats/contract/guards";
import { useQueryClient } from "@tanstack/react-query";
import { apiSend } from "./api-client";
import { speechKey } from "./chats-queries";
import { createInstallStore, refusalText } from "./install-store";

const none: SpeechInstallProgress = { kind: "none" };
const store = createInstallStore<SpeechInstallProgress>(none);

/** How long the card shows “Dictation is ready.” */
const readyMs = 3_000;

export const useSpeechInstallProgress = store.use;
export const resetSpeechInstallProgress = store.reset;
export const forgetRunningSpeechInstalls = store.forgetRunning;

export function followSpeechInstall(event: SpeechInstallEvent): void {
  const next = speechProgressFrom(event, Date.now());
  store.set(event.modelId, next);
  if (next.kind !== "ended" || next.end.kind !== "installed") return;
  setTimeout(() => {
    if (store.get(event.modelId) === next) store.set(event.modelId, none);
  }, readyMs);
}

const modelPath = (id: string) => `/v1/chats/speech/models/${encodeURIComponent(id)}`;

export function useSpeechInstallActions() {
  const queryClient = useQueryClient();
  return {
    install({ id, downloadBytes }: Pick<SpeechModel, "id" | "downloadBytes">) {
      const shown: SpeechInstallProgress = {
        kind: "running",
        bytes: 0,
        totalBytes: downloadBytes,
        startedAt: Date.now(),
      };
      store.set(id, shown);
      apiSend("POST", `${modelPath(id)}/install`, { fromScreen: true }, isSpeechAnswer).then(
        ({ models }) => {
          // An already installed model sends no event to clear the initial progress.
          const state = models.find((model) => model.id === id)?.state;
          if (state !== "installing" && store.get(id) === shown) store.set(id, none);
          void queryClient.invalidateQueries({ queryKey: speechKey });
        },
        (error: unknown) => store.set(id, { kind: "refused", message: refusalText(error) }),
      );
    },
    cancel(id: string) {
      // The end event reports cancellation. If the request fails, Cancel stays available.
      apiSend("DELETE", `${modelPath(id)}/install`, {}, isSpeechAnswer).catch(() => {});
    },
    async use(id: string) {
      const answer = await apiSend("POST", `${modelPath(id)}/use`, {}, isSpeechAnswer);
      queryClient.setQueryData(speechKey, answer);
    },
    async remove(id: string) {
      const answer = await apiSend("DELETE", modelPath(id), {}, isSpeechAnswer);
      store.set(id, none);
      queryClient.setQueryData(speechKey, answer);
    },
  };
}

import { speechInstallView, type InstallView, type SpeechInstallProgress } from "../client";
import type { SpeechModel } from "../contract";
import { InstallRowLayout, useNow } from "./AgentInstall";

export type DictationInstall = {
  model: SpeechModel;
  progress: SpeechInstallProgress;
  onInstall(): void;
  onCancel(): void;
};

/** Update the elapsed time once a second while the download runs. */
export function useSpeechInstallView(
  model: Pick<SpeechModel, "state" | "downloadBytes">,
  progress: SpeechInstallProgress,
): InstallView {
  return speechInstallView(model, progress, useNow(progress.kind === "running"));
}

/** The dictation install card above the message box. */
export function DictationInstallCard({ model, progress, onInstall, onCancel }: DictationInstall) {
  return (
    <section
      aria-label="Dictation"
      className="bg-card text-card-foreground shadow-nido-card rounded-message-box mb-0.5 border p-3"
    >
      <InstallRowLayout
        name="Dictation"
        view={useSpeechInstallView(model, progress)}
        onInstall={onInstall}
        onCancel={onCancel}
      />
    </section>
  );
}

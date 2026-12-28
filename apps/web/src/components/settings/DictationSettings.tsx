import { aboutSize, megabytes, type SpeechInstallProgress } from "@nido/chats/client";
import type { SpeechModel } from "@nido/chats/contract";
import { LineCount, useDoubleClickGuard, useSpeechInstallView } from "@nido/chats/screens";
import { Button, Skeleton } from "@nido/ui";
import { useState } from "react";
import { isChatsNotRunning, speechModel, useSpeech } from "@/api/chats-queries";
import { refusalText } from "@/api/install-store";
import { useSpeechInstallActions, useSpeechInstallProgress } from "@/api/speech-installs";
import { LoadError } from "@/components/nido/LoadError";
import { SettingsRow } from "./SettingsRow";

/** Install or remove the speech model for the whole Home. */
export function DictationSettings() {
  const speech = useSpeech();
  const progress = useSpeechInstallProgress();
  if (speech.isPending) return <Skeleton className="my-4 h-10 w-full" />;
  if (speech.isError) {
    return (
      <LoadError
        subject="Dictation"
        error={speech.error}
        message={isChatsNotRunning(speech.error) ? speech.error.message : undefined}
        onRetry={() => void speech.refetch()}
        className="py-3"
      />
    );
  }
  const model = speechModel(speech.data);
  if (!speech.data.supported || model === null) {
    return <p className="nido-settings-row-title py-3">Dictation isn't supported.</p>;
  }
  return (
    <>
      <ModelRow model={model} progress={progress(model.id)} />
      <p className="nido-settings-description pb-3">Speech model: {model.credit ?? model.name}</p>
    </>
  );
}

function ModelRow({ model, progress }: { model: SpeechModel; progress: SpeechInstallProgress }) {
  const installs = useSpeechInstallActions();
  const view = useSpeechInstallView(model, progress);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = view.action?.label ?? "Remove";
  const guard = useDoubleClickGuard(label);
  const line = view.lines[0];
  const remove = () => {
    setRemoving(true);
    setError(null);
    installs
      .remove(model.id)
      .catch((thrown: unknown) => setError(refusalText(thrown)))
      .finally(() => setRemoving(false));
  };
  // Show the size when idle. Otherwise show progress or why the install stopped.
  const description =
    view.action === null
      ? model.installedBytes === null
        ? null
        : megabytes(model.installedBytes)
      : view.action.kind === "install" && progress.kind === "none"
        ? aboutSize(model.downloadBytes)
        : line && (
            <>
              {line.text}
              <LineCount line={line} />
            </>
          );
  return (
    <SettingsRow
      title={view.status ?? "Installed"}
      description={
        <span
          role="status"
          className={line?.kind === "error" ? "text-destructive-text" : undefined}
        >
          {description}
        </span>
      }
      footer={
        error !== null ? (
          <p role="alert" className="text-ui-sm text-destructive-text">
            {error}
          </p>
        ) : null
      }
    >
      <Button
        size="sm"
        variant={view.action === null || view.action.kind === "cancel" ? "outline" : "default"}
        className="rounded-full"
        disabled={removing}
        onClick={() =>
          guard(() => {
            if (view.action === null) return remove();
            if (view.action.kind === "cancel") return installs.cancel(model.id);
            setError(null);
            installs.install(model);
          })
        }
      >
        {label}
      </Button>
    </SettingsRow>
  );
}

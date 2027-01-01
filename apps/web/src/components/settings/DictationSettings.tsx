import type { SpeechInstallProgress } from "@nido/chats/client";
import type { SpeechModel } from "@nido/chats/contract";
import {
  ignoreHeldEnter,
  LineCount,
  MenuSheet,
  SpeechModelCard,
  useDoubleClickGuard,
  useSpeechInstallView,
} from "@nido/chats/screens";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Popover,
  Skeleton,
  UiIcon,
} from "@nido/ui";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { isChatsNotRunning, useSpeech } from "@/api/chats-queries";
import { refusalText } from "@/api/install-store";
import { useSpeechInstallActions, useSpeechInstallProgress } from "@/api/speech-installs";
import { LoadError } from "@/components/nido/LoadError";
import { PHONE } from "@/components/nido/new-item/NewItemButton";
import { useMediaQuery } from "@/components/nido/use-media-query";
import { SpeechModelDetails, SpeechModelFacts } from "./SpeechModelFacts";

/** Lists the speech models you can get, use, or remove in this Home. */
export function DictationSettings() {
  const speech = useSpeech();
  const progress = useSpeechInstallProgress();
  const list = useRef<HTMLUListElement>(null);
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
  const { supported, models, inUse } = speech.data;
  if (!supported) {
    return <p className="nido-settings-row-title py-3">Dictation isn't supported.</p>;
  }
  const installed = models.filter(({ state }) => state === "installed").length;
  return (
    <ul ref={list} aria-label="Speech models">
      {models.map((model) => (
        <ModelRow
          key={model.id}
          model={model}
          progress={progress(model.id)}
          inUse={model.id === inUse}
          only={installed === 1}
          list={list}
        />
      ))}
    </ul>
  );
}

function ModelRow({
  model,
  progress,
  inUse,
  only,
  list,
}: {
  model: SpeechModel;
  progress: SpeechInstallProgress;
  inUse: boolean;
  /** Removing the only installed model also removes dictation. */
  only: boolean;
  list: RefObject<Element | null>;
}) {
  const installs = useSpeechInstallActions();
  const view = useSpeechInstallView(model, progress);
  const phone = useMediaQuery(PHONE);
  const infoRef = useRef<HTMLButtonElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installed = view.action === null;
  const used = installed && inUse;
  const label = installed ? "Use" : view.action?.kind === "install" ? "Get" : view.action?.label;
  const guard = useDoubleClickGuard(label);
  const focusInfo = () => infoRef.current?.focus();
  const pressedUse = useRef(false);
  useLayoutEffect(() => {
    // Use disappears once the model is in use. Move focus to the info button in the same row.
    if (used && pressedUse.current && document.activeElement === document.body) focusInfo();
    pressedUse.current = false;
  }, [used]);

  const change = (send: (id: string) => Promise<void>) => {
    setBusy(true);
    setError(null);
    send(model.id)
      .catch((thrown: unknown) => setError(refusalText(thrown)))
      .finally(() => setBusy(false));
  };
  const act = () => {
    if (busy) return;
    if (installed) {
      pressedUse.current = true;
      return change(installs.use);
    }
    if (view.action?.kind === "cancel") return installs.cancel(model.id);
    setError(null);
    installs.install(model);
  };
  const about = `About ${model.shortName}`;
  const details = (
    <div ref={detailsRef} onKeyDown={ignoreHeldEnter}>
      <SpeechModelDetails
        model={model}
        onRemove={
          installed && !busy
            ? () => {
                setOpen(false);
                setAsking(true);
              }
            : null
        }
      />
    </div>
  );
  const running = view.action?.kind === "cancel";
  const [line] = view.lines;
  const problem = error ?? (line?.kind === "error" ? line.text : null);
  return (
    <li className="flex items-center gap-3 border-b py-3 last:border-b-0">
      {/* Get and Use stay outside the card’s trigger so holding them still presses them. */}
      <SpeechModelCard model={model} side="top" list={list} tapOpens disabled={open || asking}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="nido-settings-row-title truncate">{model.shortName}</span>
            <Button
              ref={infoRef}
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground -my-1 -ml-1.5"
              aria-label={about}
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <UiIcon icon="ui.settings.about" />
            </Button>
          </div>
          {running ? (
            <p className="nido-settings-description">{view.status}</p>
          ) : (
            <SpeechModelFacts model={model} />
          )}
          <p role="status" className="nido-settings-description empty:hidden">
            {running && line ? (
              <>
                {line.text}
                <LineCount line={line} />
              </>
            ) : null}
          </p>
          {problem !== null ? (
            <p role="alert" className="text-ui-sm text-destructive-text">
              {problem}
            </p>
          ) : null}
        </div>
      </SpeechModelCard>
      {used ? (
        <span className="text-ui-sm text-muted-foreground flex items-center gap-1 px-2">
          <UiIcon icon="ui.menu.checked" size={16} />
          In use
        </span>
      ) : (
        <Button
          size="sm"
          variant={installed || running ? "outline" : "default"}
          className="aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:pointer-events-none aria-disabled:shadow-none"
          // Keep the button focused while the change is saved.
          aria-disabled={busy || undefined}
          aria-label={`${label} ${model.shortName}`}
          onKeyDown={ignoreHeldEnter}
          onClick={() => guard(act)}
        >
          {label}
        </Button>
      )}
      {phone ? (
        <MenuSheet
          open={open}
          onOpenChange={setOpen}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!asking) focusInfo();
          }}
          title={about}
        >
          {details}
        </MenuSheet>
      ) : open ? (
        <Popover
          anchor={infoRef}
          onClose={() => {
            if (detailsRef.current?.contains(document.activeElement)) focusInfo();
            setOpen(false);
          }}
          aria-label={about}
          className="max-h-(--available-height) w-[340px] overflow-y-auto"
        >
          {details}
        </Popover>
      ) : null}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          onKeyDown={ignoreHeldEnter}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusInfo();
          }}
        >
          <DialogHeader>
            <DialogTitle>Remove {only ? "dictation" : model.shortName}?</DialogTitle>
            <DialogDescription>This will delete the speech model.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="destructive"
              onClick={() => {
                setAsking(false);
                change(installs.remove);
              }}
            >
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
}

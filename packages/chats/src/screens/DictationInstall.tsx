import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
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

/** Ignore a second click when one button replaces another under the pointer. */
export const doubleClickMs = 500;

/** A double-click on Install could otherwise cancel the download. */
export function useDoubleClickGuard(action: string | undefined): (run: () => void) => void {
  const changedAt = useRef(-Infinity);
  const last = useRef(action);
  useLayoutEffect(() => {
    if (last.current !== action) changedAt.current = performance.now();
    last.current = action;
  }, [action]);
  return (run) => {
    if (performance.now() - changedAt.current > doubleClickMs) run();
  };
}

/** Each Enter repeat clicks the focused button, even if focus moved since the first press. */
export function ignoreHeldEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}

/** The dictation install card above the message box. */
export function DictationInstallCard({
  id,
  focusButton,
  install: { model, progress, onInstall, onCancel },
  onFocusLost,
}: {
  id: string;
  /** Move focus into the card only when opened from the keyboard. */
  focusButton: boolean;
  install: DictationInstall;
  /** Return focus to Dictate if removing the button left nothing focused. */
  onFocusLost(): void;
}) {
  const ref = useRef<HTMLElement>(null);
  const view = useSpeechInstallView(model, progress);
  const guard = useDoubleClickGuard(view.action?.label);
  const ready = view.action === null;
  useEffect(() => {
    if (focusButton) ref.current?.querySelector("button")?.focus();
  }, [focusButton]);
  useEffect(() => {
    if (ready && document.activeElement === document.body) onFocusLost();
    // Only restore focus when the button disappears. The parent recreates onFocusLost
    // on every render, so including it could steal focus again while the card is open.
  }, [ready]);
  return (
    <section
      ref={ref}
      id={id}
      aria-label="Dictation"
      onKeyDown={ignoreHeldEnter}
      className="bg-card text-card-foreground shadow-nido-card rounded-message-box mb-0.5 border p-3"
    >
      <InstallRowLayout
        name="Dictation"
        view={view}
        onInstall={() => guard(onInstall)}
        onCancel={() => guard(onCancel)}
      />
    </section>
  );
}

import {
  Button,
  cn,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { joinWords, type DictationProblem, type DictationState } from "../client";
import type { SpeechModel } from "../contract";
import type { DictationInstall } from "./DictationInstall";
import { SpeechModelCard } from "./SpeechModelCard";
import { SpeechModelIcons } from "./SpeechModelIcons";

export type BoxDictation = {
  state: DictationState;
  /** Microphone level from 0 (silence) to 1 (loudest). */
  level(): number;
  start(): void;
  /** Wait for the last words. A null result means Send must leave the draft unsent. */
  finish(): Promise<string | null>;
  discard(): void;
  /** The open install card, or null when it's closed. */
  install: DictationInstall | null;
  /**
   * Installed speech models for the menu on Dictate. When no model is in use,
   * this is null and Dictate has no menu.
   */
  models: DictationModels | null;
};

export type DictationModels = {
  installed: readonly SpeechModel[];
  inUse: string;
  onUse(id: string): void;
  /** Opens the model list in Settings. */
  onSettings(): void;
  /** Why the last switch failed, or null. */
  error: unknown;
};

/** Match the background of the model and mode buttons. */
const fill = "bg-foreground/8 hover:bg-foreground/12 dark:hover:bg-foreground/12";

export function DictateButton({
  expanded,
  controls,
  models,
  onClick,
}: {
  expanded?: boolean;
  controls?: string;
  models: DictationModels | null;
  onClick(byKey: boolean): void;
}) {
  const toSettings = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const dictate = (
    <Button
      ref={button}
      variant="ghost"
      size="icon"
      className={cn(
        fill,
        models && "pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]",
      )}
      aria-label="Dictate"
      aria-expanded={expanded}
      aria-controls={controls}
      data-dictate=""
      // Keyboard clicks have a click count of zero.
      onClick={({ detail }) => onClick(detail === 0)}
    >
      <UiIcon icon="ui.chats.dictate" />
    </Button>
  );
  if (models === null) return dictate;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{dictate}</ContextMenuTrigger>
      <ContextMenuContent
        aria-label="Speech models"
        ref={menu}
        onCloseAutoFocus={(event) => {
          if (!toSettings.current) return;
          // Settings returns focus to whatever had it when it opened, so focus Dictate first.
          toSettings.current = false;
          event.preventDefault();
          button.current?.focus();
          models.onSettings();
        }}
      >
        <ContextMenuRadioGroup value={models.inUse}>
          {models.installed.map((model) => (
            <SpeechModelCard
              key={model.id}
              model={model}
              side={window.matchMedia("(pointer: fine)").matches ? "right" : "top"}
              // Show the card beside the menu for a mouse. On touch screens, show it above
              // the menu so a finger won't cover it.
              list={menu}
            >
              <ContextMenuRadioItem
                value={model.id}
                indicator="check"
                aria-label={model.shortName}
                onSelect={() => {
                  if (model.id !== models.inUse) models.onUse(model.id);
                }}
              >
                <span className="flex flex-col gap-1 py-0.5">
                  {model.shortName}
                  <span className="text-sub text-muted-foreground flex items-center gap-3">
                    <SpeechModelIcons model={model} />
                  </span>
                </span>
              </ContextMenuRadioItem>
            </SpeechModelCard>
          ))}
        </ContextMenuRadioGroup>
        <ContextMenuSeparator />
        <ContextMenuItem
          onSelect={() => {
            toSettings.current = true;
          }}
        >
          Dictation settings
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function DictatingBox({
  before,
  placeholder,
  dictation,
  canSend,
  sending,
  textClassName,
  textStyle,
  onStop,
  onSend,
}: {
  /** Draft text from before dictation started. */
  before: string;
  placeholder: string;
  dictation: BoxDictation;
  canSend: boolean;
  /** Show the spinner only after a tap on Send. Stop dictating alone leaves the arrow in place. */
  sending: boolean;
  textClassName: string;
  textStyle: CSSProperties;
  onStop(): void;
  onSend(): void;
}) {
  const { phase, text: said, tail, late } = dictation.state;
  const textId = useId();
  const [shown, setShown] = useState(true);
  const textRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<HTMLButtonElement>(null);
  const text = joinWords(before, said);
  const finishing = phase === "finishing";

  useEffect(() => {
    // Move focus to Stop dictating only if removing Dictate left nothing focused.
    if (document.activeElement === document.body) stopRef.current?.focus();
  }, []);
  useEffect(() => {
    // Keep the newest words in view, including when the text reappears.
    if (textRef.current) textRef.current.scrollTop = textRef.current.scrollHeight;
  }, [text, tail, late, shown]);

  return (
    <>
      <div
        ref={textRef}
        id={textId}
        hidden={!shown}
        style={textStyle}
        className={`${textClassName} w-full overflow-y-auto break-words whitespace-pre-wrap`}
      >
        {text === "" && tail === "" && !late ? (
          <span className="text-muted-foreground">{placeholder}</span>
        ) : (
          text
        )}
        {tail === "" ? null : (
          <span className="text-muted-foreground">{joinWords(text, tail).slice(text.length)}</span>
        )}
        {/* Dimmed words already show that more words are coming. */}
        {late && tail === "" ? (
          <>
            {text === "" ? null : " "}
            <ComingWords />
          </>
        ) : null}
      </div>
      <div className="flex w-full items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          className={fill}
          aria-label="Discard dictation"
          onClick={() => dictation.discard()}
        >
          <UiIcon icon="ui.action.close" />
        </Button>
        <button
          type="button"
          aria-label={shown ? "Hide dictated text" : "Show dictated text"}
          aria-expanded={shown}
          aria-controls={textId}
          onClick={() => setShown(!shown)}
          className="focus-visible:ring-ring rounded-control flex h-(--control-height) min-w-0 flex-1 cursor-pointer items-center justify-center outline-none focus-visible:ring-(length:--focus-ring-width)"
        >
          <SoundWave level={dictation.level} />
        </button>
        <Button
          ref={stopRef}
          variant="ghost"
          size="icon"
          className={fill}
          aria-label="Stop dictating"
          disabled={finishing}
          onClick={onStop}
        >
          <UiIcon icon="ui.chats.stop" />
        </Button>
        <Button
          size="icon"
          className="disabled:bg-primary disabled:text-primary-foreground disabled:opacity-50"
          aria-label="Send"
          aria-busy={sending || undefined}
          disabled={!canSend}
          onClick={onSend}
        >
          {sending ? (
            <span
              aria-hidden
              className="border-primary-foreground/40 border-t-primary-foreground size-4 animate-spin rounded-full border-2"
            />
          ) : (
            <UiIcon icon="ui.chats.send" />
          )}
        </Button>
      </div>
    </>
  );
}

/** Three gray dots mark where the next words will appear. They stay still with reduced motion. */
function ComingWords() {
  return (
    <span
      data-slot="coming-words"
      aria-hidden="true"
      className="*:bg-muted-foreground inline-flex h-lh items-center gap-1 align-top *:size-1.5 *:animate-pulse *:rounded-full"
    >
      <span />
      <span className="[animation-delay:200ms]" />
      <span className="[animation-delay:400ms]" />
    </span>
  );
}

/**
 * Full-volume heights in pixels repeat from the middle bar outward. With reduced motion,
 * the bars stay at these heights. Otherwise, they shrink to quietBar in silence.
 */
const bars = [24, 15, 20, 11, 6, 7, 14, 22, 12];
const quietBar = 3;
const barWidth = 3;
const barGap = 4;

const fullHeight = (fromMiddle: number) =>
  bars[((fromMiddle % bars.length) + bars.length) % bars.length] ?? quietBar;

/** Use an odd count so sound spreads both ways from a single middle bar. */
function barsIn(width: number): number {
  const fit = Math.floor((width + barGap) / (barWidth + barGap));
  return Math.max(1, fit % 2 === 0 ? fit - 1 : fit);
}

/**
 * Fill the row with as many bars as fit. From the center out, each bar follows
 * its neighbor one frame later.
 */
function SoundWave({ level }: { level(): number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [count, setCount] = useState(bars.length);
  useLayoutEffect(() => {
    const wave = ref.current;
    if (!wave || typeof ResizeObserver === "undefined") return;
    const measure = () => setCount(barsIn(wave.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wave);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const wave = ref.current;
    if (!wave) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const middle = (count - 1) / 2;
    let recent: number[] = [];
    let frame = 0;
    const setHeights = (heard: (fromMiddle: number) => number) => {
      for (const [at, bar] of [...wave.children].entries()) {
        if (!(bar instanceof HTMLElement)) continue;
        const full = fullHeight(at - middle);
        bar.style.height = `${quietBar + (full - quietBar) * heard(Math.abs(at - middle))}px`;
      }
    };
    const draw = () => {
      const last = recent[0] ?? 0;
      recent = [last + (level() - last) * 0.35, ...recent].slice(0, middle + 1);
      setHeights((fromMiddle) => recent[fromMiddle] ?? 0);
      frame = requestAnimationFrame(draw);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (still.matches) setHeights(() => 1);
      else draw();
    };
    run();
    still.addEventListener("change", run);
    return () => {
      cancelAnimationFrame(frame);
      still.removeEventListener("change", run);
    };
  }, [level, count]);
  return (
    <span
      ref={ref}
      data-slot="sound-bars"
      aria-hidden="true"
      // Bar heights change every frame. Keep layout changes inside this span.
      className="flex h-6 w-full items-center justify-center [contain:strict]"
      style={{ gap: barGap }}
    >
      {Array.from({ length: count }, (_, at) => (
        <span
          key={at}
          className="bg-primary rounded-round shrink-0"
          style={{ width: barWidth, height: quietBar }}
        />
      ))}
    </span>
  );
}

export function dictationProblemLines(problem: DictationProblem): {
  reason: string;
  help: string | null;
} {
  const only = (reason: string) => ({ reason, help: null });
  switch (problem.kind) {
    case "microphone-lost":
      return only("Microphone disconnected.");
    case "too-slow":
      return only("Speech model too slow.");
    case "server":
      return only(
        problem.error instanceof Error && problem.error.message !== ""
          ? problem.error.message
          : "Something went wrong.",
      );
    case "microphone":
      switch (problem.problem) {
        case "denied":
          return {
            reason: "Microphone access denied.",
            help: "Allow the microphone for this site in the browser's settings.",
          };
        case "not-found":
          return only("Microphone not found.");
        case "insecure-page":
          return only("Dictation requires HTTPS.");
        case "not-supported":
          return only("Browser not supported.");
        case "failed":
          return only("Microphone not available.");
      }
  }
}

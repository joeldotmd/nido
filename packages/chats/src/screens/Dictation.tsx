import { Button, UiIcon } from "@nido/ui";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { joinWords, type DictationProblem, type DictationState } from "../client";
import type { DictationInstall } from "./DictationInstall";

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
};

/** Match the background of the model and mode buttons. */
const fill = "bg-foreground/8 hover:bg-foreground/12 dark:hover:bg-foreground/12";

export function DictateButton({
  expanded,
  controls,
  onClick,
}: {
  expanded?: boolean;
  controls?: string;
  onClick(byKey: boolean): void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className={fill}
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
 * Heights in pixels at full volume. With reduced motion the bars stay at these heights.
 * Otherwise they shrink to quietBar in silence.
 */
const bars = [7, 14, 22, 12, 24, 15, 20, 11, 6];
const quietBar = 3;
/** Each bar follows its neighbor this many frames later, from the center out. */
const framesPerBar = 3;

function SoundWave({ level }: { level(): number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const wave = ref.current;
    if (!wave) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const middle = (bars.length - 1) / 2;
    let recent: number[] = [];
    let frame = 0;
    const draw = () => {
      const last = recent[0] ?? 0;
      recent = [last + (level() - last) * 0.35, ...recent].slice(0, framesPerBar * middle + 1);
      for (const [at, bar] of [...wave.children].entries()) {
        if (!(bar instanceof HTMLElement)) continue;
        const heard = recent[Math.abs(at - middle) * framesPerBar] ?? 0;
        bar.style.height = `${quietBar + ((bars[at] ?? 0) - quietBar) * heard}px`;
      }
      frame = requestAnimationFrame(draw);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      if (!still.matches) return draw();
      for (const [at, bar] of [...wave.children].entries()) {
        if (bar instanceof HTMLElement) bar.style.height = `${bars[at] ?? 0}px`;
      }
    };
    run();
    still.addEventListener("change", run);
    return () => {
      cancelAnimationFrame(frame);
      still.removeEventListener("change", run);
    };
  }, [level]);
  return (
    <span ref={ref} aria-hidden="true" className="flex items-center gap-1">
      {bars.map((height, at) => (
        <span key={at} className="bg-primary rounded-round w-[3px]" style={{ height }} />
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

import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import type { NidoSettings } from "@nido/core/settings-contract";
import { useCallback, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { cn } from "../cn";
import { buttonVariants } from "./button";
import { UiIcon } from "../icons/UiIcon";
import { useOnScreenKeyboard, useOnScreenKeyboardTop } from "../on-screen-keyboard";

/**
 * shadcn's Toast on Base UI, written by hand from its registry source. Only the parts Nido uses are
 * here.
 *
 * Show a toast with `toast.add({ title })`. Adding again with the same `id` updates that toast in
 * place and starts its time again. Use `actionProps` for a single button. It sits on the right
 * beside the last line of text if there’s room, or below the text otherwise. Set `timeout: 0` to
 * show a close button and keep the toast open until someone acts on it or closes it. Use `type:
 * "error"` for an error icon or `type: "done"` for a checkmark. For `type: "choice"`, pass `data: {
 * choices, onPoint }`. Each button has an outline so no choice looks like the default. `onPoint`
 * runs when the pointer or focus enters or leaves the toast.
 */
const toast = ToastPrimitive.createToastManager();

/** How long a toast stays when nothing holds it, in milliseconds. */
const TOAST_TIMEOUT = 4000;

export type ToastPosition = NidoSettings["appearance.toastPosition"];

type Edge = "top" | "bottom";
type Side = "left" | "right";

const edgeOf = (position: ToastPosition): Edge => (position.startsWith("top") ? "top" : "bottom");
// Centered toasts swipe away to the right, like those on the right.
const sideOf = (position: ToastPosition): Side => (position.endsWith("left") ? "left" : "right");

// How a toast stacks and moves in and out at each edge. The bottom edge is shadcn's; the top
// mirrors it.
const TOAST_EDGE_CLASSES: Record<Edge, string> = {
  bottom: cn(
    "bottom-0 origin-bottom after:top-full",
    "[--offset-y:calc(var(--toast-offset-y)*-1+calc(var(--toast-index)*var(--gap)*-1)+var(--toast-swipe-movement-y))]",
    "[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)-(var(--toast-index)*var(--peek))-(var(--shrink)*var(--height))))_scale(var(--scale))]",
    "data-starting-style:[transform:translateY(150%)]",
    "[&[data-ending-style]:not([data-limited]):not([data-swipe-direction])]:[transform:translateY(150%)]",
  ),
  top: cn(
    "top-0 origin-top after:bottom-full",
    "[--offset-y:calc(var(--toast-offset-y)+calc(var(--toast-index)*var(--gap))+var(--toast-swipe-movement-y))]",
    "[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+(var(--toast-index)*var(--peek))+(var(--shrink)*var(--height))))_scale(var(--scale))]",
    "data-starting-style:[transform:translateY(-150%)]",
    "[&[data-ending-style]:not([data-limited]):not([data-swipe-direction])]:[transform:translateY(-150%)]",
  ),
};

// A toast swipes away toward its own edge, or toward its side.
const swipeDirections = (edge: Edge, side: Side): ("up" | "down" | Side)[] => [
  edge === "bottom" ? "down" : "up",
  side,
];

// `--toast-clearance` moves the viewport clear of Preview's controls when they'd overlap, and
// `--keyboard-top` down to the visible part of the page while an on-screen keyboard is open.
const BOTTOM = "bottom-[calc(1rem+var(--toast-clearance,0px))]";
const TOP = "top-[calc(1rem+var(--toast-clearance,0px)+var(--keyboard-top,0px))]";
const VIEWPORT_POSITION_CLASSES: Record<ToastPosition, string> = {
  "bottom-right": `${BOTTOM} sm:right-4 sm:left-auto sm:mx-0`,
  "bottom-center": BOTTOM,
  "bottom-left": `${BOTTOM} sm:left-4 sm:right-auto sm:mx-0`,
  "top-right": `${TOP} sm:right-4 sm:left-auto sm:mx-0`,
  "top-center": TOP,
  "top-left": `${TOP} sm:left-4 sm:right-auto sm:mx-0`,
};

// An open on-screen keyboard covers the bottom of the screen, so every toast shows at the top, on
// the same side.
const ABOVE_KEYBOARD: Record<ToastPosition, ToastPosition> = {
  "bottom-right": "top-right",
  "bottom-center": "top-center",
  "bottom-left": "top-left",
  "top-right": "top-right",
  "top-center": "top-center",
  "top-left": "top-left",
};

function ToastViewport({
  className,
  position,
  ...props
}: ToastPrimitive.Viewport.Props & { position: ToastPosition }) {
  return (
    <ToastPrimitive.Viewport
      data-slot="toast-viewport"
      className={cn(
        // In front of everything else on the page, open dialogs and the connection notice
        // included, so a toast is never covered.
        "pointer-events-none fixed inset-x-4 z-70 mx-auto w-auto max-w-sm outline-none sm:w-full",
        VIEWPORT_POSITION_CLASSES[position],
        className,
      )}
      {...props}
    />
  );
}

function Toast({
  className,
  edge,
  side,
  ...props
}: ToastPrimitive.Root.Props & { edge: Edge; side: Side }) {
  return (
    <ToastPrimitive.Root
      data-slot="toast"
      swipeDirection={swipeDirections(edge, side)}
      className={cn(
        "group/toast bg-popover text-popover-foreground text-toast rounded-toast focus-visible:border-ring focus-visible:ring-ring/50 pointer-events-auto absolute right-0 z-[calc(1000-var(--toast-index))] w-full border-(length:--toast-border-width) border-(--floating-edge) shadow-(--toast-shadow) will-change-transform outline-none select-none focus-visible:ring-(length:--focus-ring-width)",
        "[--gap:0.75rem] [--height:var(--toast-frontmost-height,var(--toast-height))] [--peek:0.75rem] [--scale:calc(max(0,1-(var(--toast-index)*0.1)))] [--shrink:calc(1-var(--scale))]",
        "nido-motion-panel h-(--height) transition-[transform,opacity,height]",
        "after:absolute after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full after:content-['']",
        TOAST_EDGE_CLASSES[edge],
        "data-expanded:h-(--toast-height) data-expanded:[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))]",
        "data-limited:opacity-0",
        "data-ending-style:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+150%))]",
        "data-ending-style:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))]",
        "data-ending-style:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--offset-y))]",
        "data-ending-style:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)-150%))]",
        className,
      )}
      {...props}
    />
  );
}

function ToastContent({ className, ...props }: ToastPrimitive.Content.Props) {
  return (
    <ToastPrimitive.Content
      data-slot="toast-content"
      className={cn(
        "nido-motion-standard flex h-full items-center gap-(--toast-gap) overflow-hidden px-(--toast-padding-x) py-(--toast-padding-y) transition-opacity data-behind:opacity-0 data-expanded:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

function ToastText() {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {/* A toast's title is a line of text, not a heading. */}
      <ToastPrimitive.Title
        render={<p />}
        data-slot="toast-title"
        className="[&:not(:last-child):not(:has(+_*_[role=progressbar]))]:font-semibold"
      />
      {/* A div, so it can hold a move's progress bar. */}
      <ToastPrimitive.Description
        render={<div />}
        data-slot="toast-description"
        className="text-muted-foreground"
      />
    </div>
  );
}

/** Align the error icon or checkmark with the first line of text. */
function iconOf(type: string | undefined) {
  if (type === "error") {
    return (
      <UiIcon
        icon="ui.status.error"
        size={20}
        className="text-status-error-foreground mt-px self-start"
      />
    );
  }
  if (type === "done") {
    return (
      <UiIcon icon="ui.status.done" size={16} className="mt-[calc((1lh-1rem)/2)] self-start" />
    );
  }
  return null;
}

/**
 * Set `data-one-line` on the box while the button sits beside the only line of text. CSS can’t tell,
 * so this measures where the button lands, on each render and whenever the box changes size. It
 * skips React state so the toast opens at its final height. What depends on it needs
 * `transition-none`, because reduced motion gives everything a 1ms transition.
 */
function useOneLine() {
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLDivElement>(null);
  const measure = useCallback(() => {
    const button = buttonRef.current;
    if (!button) return;
    // Beside the first line, the button is at most 7px down. Anywhere else, it’s a full line down.
    const oneLine = button.offsetTop < button.offsetHeight / 2;
    boxRef.current?.toggleAttribute("data-one-line", oneLine);
  }, []);
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const resize = new ResizeObserver(measure);
    resize.observe(box);
    return () => resize.disconnect();
  }, [measure]);
  return { boxRef, buttonRef };
}

/**
 * Keep the last text element inline so the button can float to its right or wrap below it. Center
 * the button vertically beside a single line. For longer messages, start the button 7px below the
 * top of the last line to leave space below the line above.
 */
function ToastTextWithAction({ icon, closes }: { icon: ReactNode; closes: boolean }) {
  const { boxRef, buttonRef } = useOneLine();
  return (
    <div
      ref={boxRef}
      className={cn(
        "group/box flex min-w-0 flex-1 gap-(--toast-gap) transition-none",
        // Lowers one line of text to the center of the button, which moves back up by as much.
        "[--text-down:calc((var(--control-height-sm)_-_1lh)_/_2)] data-one-line:[translate:0_var(--text-down)]",
      )}
    >
      {icon}
      <div className="relative flow-root min-w-0 flex-1 wrap-anywhere">
        {/* Keeps the first line clear of Close. */}
        {closes ? (
          <span className="float-right h-lh w-[calc(var(--toast-gap)+1.125rem)]" aria-hidden />
        ) : null}
        <ToastPrimitive.Title
          render={<p />}
          data-slot="toast-title"
          className="inline has-[+[data-slot=toast-description]]:mb-1 has-[+[data-slot=toast-description]]:block has-[+[data-slot=toast-description]]:font-semibold"
        />
        <ToastPrimitive.Description
          render={<div />}
          data-slot="toast-description"
          className="text-muted-foreground inline"
        />
        {/* This invisible spacer makes the last line 5px taller, so a button that wraps starts 12px
            below the text. */}
        <span
          aria-hidden
          className="inline-block h-[calc(1lh+5px)] w-0 align-top transition-none group-data-one-line/box:h-lh"
        />
        {closes ? (
          <ToastClose className="absolute top-0 right-0 mt-[calc((1lh-var(--control-height-sm))/2)]" />
        ) : null}
        <div
          ref={buttonRef}
          className="relative float-right mt-[7px] ml-(--toast-gap) flex transition-none group-data-one-line/box:top-[calc(-1*var(--text-down))] group-data-one-line/box:mt-0"
        >
          <ToastPrimitive.Action
            data-slot="toast-action"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Give Close its own space at the top right so text never wraps under it. The margins
 * center the × on the first line (1lh) and align it with the right edge of the content
 * without letting the larger hit area make the toast taller.
 */
function ToastClose({ className }: { className?: string }) {
  return (
    <ToastPrimitive.Close
      data-slot="toast-close"
      className={cn(
        "nido-motion-fast rounded-icon-button hover:bg-accent focus-visible:ring-ring my-[calc((1lh-var(--control-height-sm))/2)] -mr-[calc((var(--control-height-sm)-1.125rem)/2)] inline-flex size-(--control-height-sm) shrink-0 items-center justify-center self-start outline-none focus-visible:ring-(length:--focus-ring-width)",
        className,
      )}
    >
      <UiIcon icon="ui.action.close" />
      <span className="sr-only">Close</span>
    </ToastPrimitive.Close>
  );
}

/** One of a choice toast's buttons. */
export type ToastChoice = { label: string; onClick: () => void };

/** A choice toast's buttons and its `onPoint`, read from its `data`. */
function choiceOf(data: unknown): {
  choices: ToastChoice[];
  onPoint: ((on: boolean) => void) | undefined;
} {
  if (typeof data !== "object" || data === null) return { choices: [], onPoint: undefined };
  const choices: ToastChoice[] = [];
  if ("choices" in data && Array.isArray(data.choices)) {
    for (const value of data.choices) {
      const choice: unknown = value;
      if (typeof choice !== "object" || choice === null) continue;
      if ("label" in choice && typeof choice.label === "string") {
        if ("onClick" in choice && typeof choice.onClick === "function") {
          const { label, onClick } = choice;
          choices.push({ label, onClick: () => void onClick() });
        }
      }
    }
  }
  const point = "onPoint" in data && typeof data.onPoint === "function" ? data.onPoint : undefined;
  return { choices, onPoint: point ? (on: boolean) => void point(on) : undefined };
}

function ToastList({ edge, side }: { edge: Edge; side: Side }) {
  const { toasts } = ToastPrimitive.useToastManager();
  return toasts.map((shown) => {
    const { choices, onPoint } = shown.type === "choice" ? choiceOf(shown.data) : choiceOf(null);
    return (
      <Toast
        key={shown.id}
        toast={shown}
        edge={edge}
        side={side}
        onPointerEnter={onPoint ? () => onPoint(true) : undefined}
        onPointerLeave={onPoint ? () => onPoint(false) : undefined}
        onFocus={onPoint ? () => onPoint(true) : undefined}
        onBlur={
          onPoint
            ? (event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) onPoint(false);
              }
            : undefined
        }
      >
        {shown.type === "choice" ? (
          // A choice: its buttons under the text, on the left, each outlined.
          <ToastContent className="flex-col items-stretch gap-2.5">
            <div className="flex items-center gap-(--toast-gap)">
              <ToastText />
              {shown.timeout === 0 ? <ToastClose /> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {choices.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  data-slot="toast-choice"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                  onClick={choice.onClick}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </ToastContent>
        ) : shown.type === "error" || shown.actionProps ? (
          <ToastContent>
            {shown.actionProps ? (
              <ToastTextWithAction icon={iconOf(shown.type)} closes={shown.timeout === 0} />
            ) : (
              <>
                {iconOf(shown.type)}
                <ToastText />
                {shown.timeout === 0 ? <ToastClose /> : null}
              </>
            )}
          </ToastContent>
        ) : (
          <ToastContent>
            {shown.type === "done" ? <UiIcon icon="ui.status.done" size={16} /> : null}
            <ToastText />
            {shown.timeout === 0 ? <ToastClose /> : null}
          </ToastContent>
        )}
      </Toast>
    );
  });
}

/** How much of each toast behind the frontmost one shows past it (the toasts' `--peek`), in pixels. */
const TOAST_PEEK = 12;

/**
 * Sets `--toast-stack-height` on `<html>`: how far the stacked toasts reach up from their bottom
 * edge, in pixels, or 0 while no toast shows at the bottom. Something drawn behind them, such as
 * the connection notice on a phone, can then keep a strip of itself in view above them.
 */
function ToastStackHeight({ edge }: { edge: Edge }) {
  const { toasts } = ToastPrimitive.useToastManager();
  const stacked = toasts.filter((shown) => shown.transitionStatus !== "ending" && !shown.limited);
  const front = stacked[0]?.height ?? 0;
  const height =
    edge === "bottom" && stacked.length > 0 ? front + (stacked.length - 1) * TOAST_PEEK : 0;
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--toast-stack-height", `${height}px`);
  }, [height]);
  useLayoutEffect(
    () => () => {
      document.documentElement.style.removeProperty("--toast-stack-height");
    },
    [],
  );
  return null;
}

/** `--keyboard-top` as a style; React's `CSSProperties` has no custom properties. */
function keyboardTopStyle(top: number): CSSProperties {
  const variables: Record<`--${string}`, string> = { "--keyboard-top": `${top}px` };
  return variables;
}

/**
 * The page's one toast area. Base UI announces its toasts politely and holds them while the pointer
 * is over them or one has keyboard focus (F6 jumps to them). `position` comes from the Notification
 * position setting. While an on-screen keyboard is open, the toasts, those already showing too,
 * move to the top of the screen, and go back when it closes.
 */
function Toaster({
  position = "bottom-right",
  timeout = TOAST_TIMEOUT,
}: {
  position?: ToastPosition;
  timeout?: number;
}) {
  const keyboard = useOnScreenKeyboard();
  const keyboardTop = useOnScreenKeyboardTop();
  const shownAt = keyboard ? ABOVE_KEYBOARD[position] : position;
  return (
    <ToastPrimitive.Provider toastManager={toast} timeout={timeout}>
      <ToastPrimitive.Portal data-slot="toast-portal">
        <ToastViewport position={shownAt} style={keyboardTopStyle(keyboardTop)}>
          <ToastList edge={edgeOf(shownAt)} side={sideOf(shownAt)} />
        </ToastViewport>
      </ToastPrimitive.Portal>
      <ToastStackHeight edge={edgeOf(shownAt)} />
    </ToastPrimitive.Provider>
  );
}

export { Toaster, toast };

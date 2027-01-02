import {
  cn,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  UiIcon,
  useInvertedGlassMode,
  useMenuSurface,
} from "@nido/ui";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import type { SpeechModel, SpeechSpeed } from "../contract";
import { SpeedMeter } from "./SpeechModelIcons";
import { accuracyOf, languagesFor, shownLanguages, speedWords } from "./speech-model-facts";

const sides = ["top", "right", "bottom", "left"] as const;
const aligns = ["start", "center", "end"] as const;
type Place = { side: (typeof sides)[number]; align: (typeof aligns)[number] };

/** Above the list, the card can be several rows away, so the mouse needs more time to reach it. */
const graceMs = { beside: 300, above: 600 };
/** Matches the card’s `w-90` class, which grows with the browser’s font size. */
const cardRems = 22.5;
const sideGap = 10;
const edgeGap = 8;
const scrollStep = 40;

/** Whether the card fits on either side of the list. */
function fitsBeside(list: Element | null): boolean {
  if (list === null) return false;
  const { left, right } = list.getBoundingClientRect();
  const cardWidth = cardRems * parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Math.max(left, window.innerWidth - right) >= cardWidth + sideGap + edgeGap;
}

/** Return false at either end of the list so the arrow key can move to the next row. */
function scrolls(card: HTMLElement | null, key: string): boolean {
  if (card === null || (key !== "ArrowDown" && key !== "ArrowUp")) return false;
  const from = card.scrollTop;
  card.scrollTop += key === "ArrowDown" ? scrollStep : -scrollStep;
  return card.scrollTop !== from;
}

function Fact({
  icon,
  label,
  value,
  children,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <div className="text-menu flex">
      <span className="text-muted-foreground mr-2 flex h-[1lh] shrink-0 items-center">{icon}</span>
      <p className="text-muted-foreground w-20 shrink-0">{label}</p>
      <div className="min-w-0">
        <p className="font-medium">{value}</p>
        <p className="text-sub text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

/** Closes the open card. In Settings, focus and the mouse can be on different models. */
let closeOpenCard: (() => void) | null = null;

const stop = (event: SyntheticEvent) => event.stopPropagation();

const unknownSpeed = { value: "Not available", line: "Shown after first use" };
const speedFact = (speed: SpeechSpeed | null) => (speed ? speedWords[speed.kind] : unknownSpeed);

/**
 * The microphone menu and the list in Settings use the same card for a speech model’s speed,
 * accuracy, and languages.
 */
export function SpeechModelCard({
  model,
  side,
  list,
  tapOpens = false,
  disabled = false,
  children,
}: {
  model: SpeechModel;
  side: "right" | "top";
  /** Anchor the card above the whole menu or list so it never covers another model. */
  list: RefObject<Element | null>;
  /** Open the card on tap. Use this only when tapping the row does nothing else. */
  tapOpens?: boolean;
  disabled?: boolean;
  /** The row, or the part of it, that opens the card. */
  children: ReactElement;
}) {
  const glass = useMenuSurface();
  /** With Inverted glass, match the menu beside it. Otherwise the card is solid. */
  const surface = useInvertedGlassMode()
    ? glass
    : { className: "bg-popover text-popover-foreground" };
  const [open, setOpen] = useState(false);
  /** Open above the list on touch screens, in narrow windows, and in Settings. */
  const [above, setAbove] = useState(side === "top");
  /**
   * Keep the card where it was when the full language list opened.
   * Otherwise the taller card could jump to the other side, away from the pointer.
   */
  const [all, setAll] = useState<Place | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const showAll = () => {
    const place = card.current?.dataset;
    setAll({
      side: sides.find((each) => each === place?.side) ?? (above ? "top" : side),
      align: aligns.find((each) => each === place?.align) ?? "start",
    });
  };
  /** While the mouse controls the card, moving focus between rows must keep it open. */
  const byMouse = useRef(false);
  /**
   * A key press wins over a mouse that only rests on the row. Otherwise this card could open
   * late and close the next model’s. Moving the mouse gives it control again.
   */
  const byKey = useRef(false);
  /** Give the mouse time to reach the card even if it crosses another row. */
  const leaving = useRef(0);
  const stay = () => window.clearTimeout(leaving.current);
  /** A late leave event from the row could close the card under the pointer. */
  const onCard = useRef(false);
  const leave = () => {
    stay();
    leaving.current = window.setTimeout(
      () => {
        if (!onCard.current) show(false);
      },
      graceMs[above ? "above" : "beside"],
    );
  };
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  const show = (next: boolean) => {
    stay();
    if (next && !open) setAbove(side === "top" || !fitsBeside(list.current));
    setOpen(next);
    if (!next) {
      setAll(null);
      onCard.current = false;
      byMouse.current = false;
    }
  };
  useEffect(() => {
    if (!open) return;
    closeOpenCard?.();
    const close = () => {
      window.clearTimeout(leaving.current);
      onCard.current = false;
      byMouse.current = false;
      byKey.current = true;
      setOpen(false);
      setAll(null);
    };
    closeOpenCard = close;
    return () => {
      if (closeOpenCard === close) closeOpenCard = null;
    };
  }, [open]);
  // Focus can open the card before the menu is in place. Until then, the menu waits invisible in
  // the window's corner. Follow it until it has zoomed to its full size, because the card may no
  // longer fit beside it.
  useEffect(() => {
    if (!open || above) return;
    let frame = 0;
    const follow = () => {
      const menu = list.current;
      const placed = menu?.checkVisibility?.({ opacityProperty: true }) ?? true;
      if (placed && !fitsBeside(menu)) return setAbove(true);
      if (!placed || menu?.getAnimations().length) frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [open, above, list]);
  // Capture Escape so it closes only the card and leaves the menu or Settings open.
  useEffect(() => {
    if (!open) return;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeOpenCard?.();
    };
    window.addEventListener("keydown", onEscape, { capture: true });
    return () => window.removeEventListener("keydown", onEscape, { capture: true });
  }, [open]);
  const speed = speedFact(model.speed);
  const languages = languagesFor(model.languages, navigator.language);
  const more = languages.length - shownLanguages;
  return (
    // Give each card its own delay so crossing another row won't open its card right away.
    <TooltipProvider delayDuration={450}>
      <Tooltip
        open={open}
        onOpenChange={(next, reason) => {
          // The menu focuses each row the mouse crosses. Keep the card open as focus moves.
          if (!next && byMouse.current && reason === "trigger-focus") return;
          if (!next && reason === "trigger-hover") return leave();
          if (next && reason === "trigger-hover") {
            if (byKey.current) return;
            byMouse.current = true;
          }
          show(next);
        }}
        disabled={disabled}
      >
        <TooltipTrigger
          asChild
          tapOpens={tapOpens}
          onPointerEnter={(event: PointerEvent) => {
            // Track mouse entry even when the keyboard already opened the card.
            // Otherwise the card stays open when the mouse leaves.
            byMouse.current = event.pointerType === "mouse";
            byKey.current = false;
            stay();
          }}
          onPointerMove={() => {
            byKey.current = false;
          }}
          onPointerLeave={() => {
            if (!byMouse.current) return;
            if (open) leave();
            else byMouse.current = false;
          }}
          onKeyDown={(event: KeyboardEvent) => {
            byMouse.current = false;
            byKey.current = true;
            // Right opens the full language list and Left closes it.
            // Up and Down scroll the list before moving to another row.
            if (!open) return;
            if (all !== null && scrolls(card.current, event.key)) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            if (event.key === "ArrowUp" || event.key === "ArrowDown") show(false);
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "ArrowLeft") setAll(null);
            else if (all === null) showAll();
          }}
        >
          {children}
        </TooltipTrigger>
        <TooltipContent
          {...surface}
          ref={card}
          side={all?.side ?? (above ? "top" : side)}
          collisionAvoidance={{ side: all ? "none" : "flip", fallbackAxisSide: "none" }}
          sideOffset={sideGap}
          align={all?.align ?? "start"}
          anchor={above ? list : undefined}
          collisionPadding={edgeGap}
          onPointerEnter={() => {
            onCard.current = true;
            stay();
          }}
          onPointerLeave={() => {
            onCard.current = false;
            if (byMouse.current) leave();
          }}
          // React passes card events up to the row, where a click would select the model.
          // Prevent the default mouse down action to keep focus on the row.
          onPointerDown={stop}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onTouchStart={stop}
          onTouchEnd={stop}
          onPointerUp={stop}
          onMouseUp={stop}
          onClick={stop}
          className={cn(
            surface.className,
            "rounded-menu border-(length:--menu-border-width) border-(--menu-edge) shadow-(--menu-shadow)",
            "flex max-h-(--available-height) w-90 max-w-[calc(100vw-1rem)] flex-col items-stretch gap-3 overflow-y-auto p-3 text-wrap",
          )}
        >
          <p className="text-menu font-semibold">{model.shortName}</p>
          <Fact
            icon={<SpeedMeter kind={model.speed?.kind ?? null} />}
            label="Speed"
            value={speed.value}
          >
            {speed.line}
          </Fact>
          <Fact
            icon={<UiIcon icon="ui.chats.speech.accuracy" size={16} />}
            label="Accuracy"
            value={accuracyOf(model) ?? "Not available"}
          >
            Correct words in English tests
          </Fact>
          <Fact
            icon={<UiIcon icon="ui.chats.speech.languages" size={16} />}
            label="Languages"
            value={String(languages.length)}
          >
            {(all ? languages : languages.slice(0, shownLanguages)).join(", ")}{" "}
            {!all && more > 0 ? (
              <button
                type="button"
                tabIndex={-1}
                className="text-foreground underline-offset-2 hover:underline"
                onClick={showAll}
              >
                +{more} more
              </button>
            ) : null}
          </Fact>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

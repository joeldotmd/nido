import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import * as React from "react";

import { HOLD_MS, SLOP } from "../press-and-hold";
import { cn } from "../cn";
import { usePortalContainer } from "./portal-container";
import { asChildRender } from "./slot";

/** Whether a tooltip stays open while the pointer moves from its trigger onto it. */
const HoverableContext = React.createContext(true);

type TooltipState = {
  /** The tooltip's id, which its trigger points to while it's open. */
  contentId: string;
  open: boolean;
  triggerRef: React.RefObject<HTMLElement | null>;
  /** A long press opens the tooltip. A press outside it closes it. */
  openByHold(): void;
  /** When the tooltip last closed after a tap or hold, on the same clock as event.timeStamp. */
  heldUntil: React.RefObject<number>;
};

const TooltipContext = React.createContext<TooltipState | null>(null);

function useTooltip() {
  const state = React.useContext(TooltipContext);
  if (!state) throw new Error("Tooltip parts must be inside a Tooltip.");
  return state;
}

function TooltipProvider({
  delayDuration = 0,
  skipDelayDuration = 300,
  disableHoverableContent = false,
  children,
}: {
  /** How long the pointer rests on a trigger before its tooltip opens, in ms. */
  delayDuration?: number;
  /** After a tooltip closes, how long the next one opens at once, in ms. */
  skipDelayDuration?: number;
  /** Close as soon as the pointer leaves the trigger, even onto the tooltip. */
  disableHoverableContent?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <TooltipPrimitive.Provider delay={delayDuration} timeout={skipDelayDuration}>
      <HoverableContext.Provider value={!disableHoverableContent}>
        {children}
      </HoverableContext.Provider>
    </TooltipPrimitive.Provider>
  );
}

function Tooltip({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  ...props
}: Omit<TooltipPrimitive.Root.Props, "onOpenChange"> & {
  /** `reason` says what opened or closed it; none when the page scrolled. */
  onOpenChange?(open: boolean, reason?: TooltipPrimitive.Root.ChangeEventReason): void;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const open = openProp ?? uncontrolledOpen;
  const setOpen = React.useCallback(
    (next: boolean, reason?: TooltipPrimitive.Root.ChangeEventReason) => {
      if (openProp === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next, reason);
    },
    [openProp, onOpenChange],
  );
  const contentId = React.useId();
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const hoverable = React.useContext(HoverableContext);
  // After a long press, this removes the listener for presses outside the tooltip.
  const held = React.useRef<(() => void) | null>(null);
  const heldUntil = React.useRef(-Infinity);
  const latestSetOpen = React.useRef(setOpen);
  React.useEffect(() => {
    latestSetOpen.current = setOpen;
  });
  const openByHold = React.useCallback(() => {
    held.current?.();
    const close = ({ target }: PointerEvent) => {
      // A press inside the tooltip keeps it open.
      if (target instanceof Element && target.closest(`#${CSS.escape(contentId)}`)) return;
      held.current?.();
      latestSetOpen.current(false);
    };
    window.addEventListener("pointerdown", close, { capture: true });
    held.current = () => {
      window.removeEventListener("pointerdown", close, { capture: true });
      held.current = null;
      heldUntil.current = performance.now();
    };
    latestSetOpen.current(true);
  }, [contentId]);
  React.useEffect(() => () => held.current?.(), []);
  // The caller can close the tooltip through `open`. The next press must not count as closing it.
  React.useEffect(() => {
    if (!open) held.current?.();
  }, [open]);

  // An open tooltip closes when the page, or anything else around its trigger, scrolls.
  React.useEffect(() => {
    if (!open) return;
    const onScroll = (event: Event) => {
      const trigger = triggerRef.current;
      if (trigger && event.target instanceof Node && event.target.contains(trigger)) setOpen(false);
    };
    window.addEventListener("scroll", onScroll, { capture: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, [open, setOpen]);

  const state = React.useMemo(
    () => ({ contentId, open, triggerRef, openByHold, heldUntil }),
    [contentId, open, openByHold],
  );
  return (
    <TooltipContext.Provider value={state}>
      <TooltipPrimitive.Root
        open={open}
        onOpenChange={(next, details) => {
          // Lifting a finger counts as leaving the trigger. Keep the tooltip open so there's time to read it.
          if (!next && held.current && details.reason === "trigger-hover") return;
          if (!next) held.current?.();
          setOpen(next, details.reason);
        }}
        disableHoverablePopup={!hoverable}
        {...props}
      />
    </TooltipContext.Provider>
  );
}

/** When triggers nest, the innermost handler runs first and claims the press. */
const claimedPresses = new WeakSet<Event>();

/**
 * Hold a finger or pen still to open the tooltip without clicking the trigger.
 * Moving to scroll cancels the hold. Inside a context menu trigger, the hold opens
 * only the menu. With `tapOpens`, a tap opens the tooltip too, and another tap closes it.
 * Buttons inside such a trigger keep their own taps and holds. With `tapClicks` as well, the tap
 * also clicks what it lands on.
 */
function usePressAndHold(
  {
    enabled,
    tapOpens,
    tapClicks,
    heldUntil,
  }: {
    enabled: boolean;
    tapOpens: boolean;
    tapClicks: boolean;
    heldUntil: React.RefObject<number>;
  },
  onHold: () => void,
) {
  const press = React.useRef<{ timer: number; x: number; y: number } | null>(null);
  const opened = React.useRef(false);
  const closes = React.useRef(false);
  const cancel = () => {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  };
  React.useEffect(() => cancel, []);
  if (!enabled) return {};
  return {
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      cancel();
      opened.current = false;
      // If the window listener closed the tooltip on pointerdown, don't reopen it on pointerup.
      closes.current = heldUntil.current >= event.timeStamp;
      if (event.pointerType === "mouse" || claimedPresses.has(event.nativeEvent)) return;
      claimedPresses.add(event.nativeEvent);
      if (event.currentTarget.closest('[data-slot="context-menu-trigger"]')) return;
      const button = event.target instanceof Element && event.target.closest("button");
      if (tapOpens && !tapClicks && button && button !== event.currentTarget) return;
      const timer = window.setTimeout(() => {
        press.current = null;
        opened.current = true;
        onHold();
      }, HOLD_MS);
      press.current = { timer, x: event.clientX, y: event.clientY };
    },
    onPointerMove(event: React.PointerEvent<HTMLElement>) {
      const from = press.current;
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > SLOP) cancel();
    },
    onPointerUp() {
      const tapped = press.current !== null;
      cancel();
      if (!tapOpens || !tapped) return;
      opened.current = !tapClicks;
      if (!closes.current) onHold();
    },
    onPointerCancel: cancel,
    onTouchEnd(event: React.TouchEvent<HTMLElement>) {
      // Without this, the browser follows with mouse events and a click.
      if (opened.current && event.cancelable) event.preventDefault();
    },
    onClickCapture(event: React.MouseEvent<HTMLElement>) {
      // A pen can click without a touch event. Keyboard clicks have `detail` set to zero.
      if (!opened.current || event.detail === 0) return;
      opened.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onContextMenu(event: React.MouseEvent<HTMLElement>) {
      // The browser's own menu would cover the tooltip.
      if (press.current || opened.current) event.preventDefault();
    },
  };
}

/** Run each `hold` handler after the caller's handler for the same event. */
function withHandlers(
  props: Partial<Record<string, unknown>>,
  hold: ReturnType<typeof usePressAndHold>,
) {
  return Object.fromEntries(
    Object.entries(hold).map(([name, handle]) => {
      const own = props[name];
      return [
        name,
        (event: never) => {
          if (typeof own === "function") own(event);
          handle(event);
        },
      ];
    }),
  );
}

function TooltipTrigger({
  asChild,
  pressAndHold = true,
  tapOpens = false,
  tapClicks = false,
  className,
  children,
  ref,
  ...props
}: Omit<TooltipPrimitive.Trigger.Props, "ref" | "className" | "style"> & {
  asChild?: boolean;
  /** Disable this when pressing and holding already has another action, such as moving a button. */
  pressAndHold?: boolean;
  /** Open the tooltip on tap. When the trigger has a tap action of its own, add `tapClicks`. */
  tapOpens?: boolean;
  /** With `tapOpens`, let the tap keep its own action too, such as choosing an option. */
  tapClicks?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
}) {
  const { contentId, open, triggerRef, openByHold, heldUntil } = useTooltip();
  const hold = usePressAndHold(
    { enabled: pressAndHold, tapOpens, tapClicks, heldUntil },
    openByHold,
  );
  const setTrigger = React.useCallback(
    (element: HTMLElement | null) => {
      triggerRef.current = element;
      if (typeof ref === "function") ref(element);
      else if (ref) ref.current = element;
    },
    [triggerRef, ref],
  );
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      ref={setTrigger}
      aria-describedby={open ? contentId : undefined}
      // The click that follows a tap would close the tooltip the tap opened.
      closeOnClick={!tapClicks}
      // A hold would select the trigger's text or open the phone's own menu for it.
      className={cn(
        pressAndHold && "pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]",
        className,
      )}
      {...props}
      {...withHandlers(props, hold)}
      {...asChildRender(asChild, children)}
    />
  );
}

function TooltipContent({
  className,
  side,
  sideOffset = 0,
  align,
  alignOffset,
  anchor,
  collisionPadding = 0,
  collisionAvoidance,
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<
    TooltipPrimitive.Positioner.Props,
    | "side"
    | "sideOffset"
    | "align"
    | "alignOffset"
    | "anchor"
    | "collisionPadding"
    | "collisionAvoidance"
  >) {
  const { contentId } = useTooltip();
  // No fade-out: a closing tooltip still takes Escape until it's gone, so a menu opened from its
  // trigger meanwhile wouldn't close on Escape.
  return (
    <TooltipPrimitive.Portal container={usePortalContainer()}>
      <TooltipPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        collisionPadding={collisionPadding}
        collisionAvoidance={collisionAvoidance}
        positionMethod="fixed"
        className="z-50 min-w-max"
      >
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          id={contentId}
          role="tooltip"
          style={{ fontSize: "var(--tooltip-text)" }}
          className={cn(
            "nido-motion-fast text-tooltip animate-in bg-foreground text-background fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 rounded-tooltip z-50 inline-flex w-fit items-center gap-(--tooltip-gap) px-(--tooltip-padding-x) py-(--tooltip-padding-y) text-balance data-[side=bottom]:origin-top data-[side=left]:origin-right data-[side=right]:origin-left data-[side=top]:origin-bottom",
            className,
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };

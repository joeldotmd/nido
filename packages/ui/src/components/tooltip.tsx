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
  /** Opens the tooltip for a press and hold. It stays open until the next press. */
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
  // While the tooltip is open after a hold, this stores the cleanup function for the next-press listener.
  const held = React.useRef<(() => void) | null>(null);
  const heldUntil = React.useRef(-Infinity);
  const latestSetOpen = React.useRef(setOpen);
  React.useEffect(() => {
    latestSetOpen.current = setOpen;
  });
  const openByHold = React.useCallback(() => {
    held.current?.();
    const close = () => {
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
  }, []);
  React.useEffect(() => () => held.current?.(), []);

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
 * only the menu. With `tapOpens`, a tap opens the tooltip too, except on a button inside the trigger.
 * Another tap on the trigger closes it.
 */
function usePressAndHold(
  {
    enabled,
    tapOpens,
    heldUntil,
  }: { enabled: boolean; tapOpens: boolean; heldUntil: React.RefObject<number> },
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
    onPointerUp(event: React.PointerEvent<HTMLElement>) {
      const button = event.target instanceof Element && event.target.closest("button");
      const tapped = press.current && !(button && button !== event.currentTarget);
      cancel();
      if (!tapOpens || !tapped) return;
      opened.current = true;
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
  className,
  children,
  ref,
  ...props
}: Omit<TooltipPrimitive.Trigger.Props, "ref" | "className" | "style"> & {
  asChild?: boolean;
  /** Disable this when pressing and holding already has another action, such as moving a button. */
  pressAndHold?: boolean;
  /** Open the tooltip on tap. Use this only when the trigger has no other tap action. */
  tapOpens?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
}) {
  const { contentId, open, triggerRef, openByHold, heldUntil } = useTooltip();
  const hold = usePressAndHold({ enabled: pressAndHold, tapOpens, heldUntil }, openByHold);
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
  children,
  ...props
}: TooltipPrimitive.Popup.Props &
  Pick<TooltipPrimitive.Positioner.Props, "side" | "sideOffset" | "align" | "alignOffset">) {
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
        collisionPadding={0}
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

import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import * as React from "react";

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

  const state = React.useMemo(() => ({ contentId, open, triggerRef }), [contentId, open]);
  return (
    <TooltipContext.Provider value={state}>
      <TooltipPrimitive.Root
        open={open}
        onOpenChange={(next, details) => setOpen(next, details.reason)}
        disableHoverablePopup={!hoverable}
        {...props}
      />
    </TooltipContext.Provider>
  );
}

function TooltipTrigger({
  asChild,
  children,
  ref,
  ...props
}: Omit<TooltipPrimitive.Trigger.Props, "ref"> & {
  asChild?: boolean;
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
}) {
  const { contentId, open, triggerRef } = useTooltip();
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
      {...props}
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

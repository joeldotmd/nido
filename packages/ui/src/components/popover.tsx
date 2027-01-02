import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import * as React from "react";

import { cn } from "../cn";
import { useMenuSurface } from "./menu-surface";
import { usePortalContainer } from "./portal-container";

/** What a popover is placed against: an element, or a box such as a text selection's. */
export type PopoverAnchor = PopoverPrimitive.Positioner.Props["anchor"];

/** Where it doesn't fit, it flips to the other side and slides along its anchor, as a menu does. */
const COLLISION_AVOIDANCE = { side: "flip", align: "shift", fallbackAxisSide: "none" } as const;
const COVER_ANCHOR = { side: "shift", align: "shift", fallbackAxisSide: "none" } as const;

/** Only a button anchor handles its own click. */
function buttonOf(anchor: PopoverAnchor): HTMLButtonElement | null {
  const at = typeof anchor === "function" ? anchor() : anchor;
  const element = at && "current" in at ? at.current : at;
  return element instanceof HTMLButtonElement ? element : null;
}

/**
 * A panel opened at `anchor`, not by a trigger, such as a box at a Page's text. The page around it
 * stays usable, and Escape or a press outside it calls `onClose`. Whoever closes it puts the focus
 * back, but only when `away` is false: after a press or a focus move elsewhere, what's typed next
 * belongs there. `positionerClassName` can move
 * it elsewhere, such as above an on-screen keyboard, without taking the focus out of it.
 */
function Popover({
  anchor,
  onClose,
  onEscape,
  side = "bottom",
  align = "start",
  sideOffset = 6,
  alignOffset = 0,
  collisionPadding = 10,
  coversAnchor = false,
  glass = true,
  initialFocus,
  className,
  positionerClassName,
  positionerStyle,
  ...props
}: Omit<PopoverPrimitive.Popup.Props, "initialFocus" | "finalFocus"> & {
  anchor: PopoverAnchor;
  /** `away` when a press outside or the focus moving elsewhere closed it. */
  onClose(away: boolean): void;
  /**
   * Override the default close action. The focused control gets the first chance to handle Escape.
   */
  onEscape?: () => void;
  side?: PopoverPrimitive.Positioner.Props["side"];
  align?: PopoverPrimitive.Positioner.Props["align"];
  sideOffset?: number;
  alignOffset?: number;
  collisionPadding?: number;
  /** Allow the panel to overlap its anchor when space is tight instead of flipping or shrinking. */
  coversAnchor?: boolean;
  /** Set to false for popovers that must stay solid, such as a table cell error. */
  glass?: boolean;
  initialFocus?: React.RefObject<HTMLElement | null>;
  positionerClassName?: string;
  positionerStyle?: React.CSSProperties;
}) {
  const surface = useMenuSurface();
  return (
    <PopoverPrimitive.Root
      open
      modal={false}
      onOpenChange={(open, { reason, event }) => {
        if (open) return;
        if (reason === "escape-key" && onEscape) return onEscape();
        // Let the button close the panel. If we close it on press or focus change,
        // the click that follows reopens it.
        const to =
          reason === "focus-out" && event instanceof FocusEvent
            ? event.relatedTarget
            : event.target;
        const outside = reason === "outside-press" || reason === "focus-out";
        if (outside && to instanceof Node && buttonOf(anchor)?.contains(to)) return;
        onClose(outside);
      }}
    >
      <PopoverPrimitive.Portal container={usePortalContainer()}>
        <PopoverPrimitive.Positioner
          anchor={anchor}
          side={side}
          align={align}
          sideOffset={sideOffset}
          alignOffset={alignOffset}
          collisionPadding={collisionPadding}
          collisionAvoidance={coversAnchor ? COVER_ANCHOR : COLLISION_AVOIDANCE}
          positionMethod="fixed"
          className={cn("z-50", positionerClassName)}
          style={positionerStyle}
        >
          <PopoverPrimitive.Popup
            {...(glass ? surface : null)}
            data-slot="popover"
            initialFocus={initialFocus ?? true}
            finalFocus={false}
            className={cn(
              "nido-motion-fast rounded-menu border-(length:--menu-border-width) border-(--menu-edge) shadow-(--menu-shadow) outline-none",
              "data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 origin-(--transform-origin)",
              glass ? surface.className : "bg-popover text-popover-foreground",
              className,
            )}
            {...props}
          />
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export { Popover };

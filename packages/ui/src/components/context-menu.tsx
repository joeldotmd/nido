import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import * as React from "react";

import { cn } from "../cn";
import {
  MenuCheckboxItem,
  MenuContext,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSubContent,
  MenuSubmenu,
  MenuSubTrigger,
  useMenuRoot,
} from "./menu";
import { asChildRender } from "./slot";

function ContextMenu({
  modal: _modal,
  forceClosed = false,
  onOpenChange,
  ...props
}: Omit<ContextMenuPrimitive.Root.Props, "onOpenChange" | "actionsRef"> & {
  /** Every context menu here lets the page work while it's open (`MenuPopup` sees to it). */
  modal?: false;
  /**
   * Set `forceClosed` to close an open menu when a drag starts. Focus goes back as usual, but
   * without scrolling to it.
   */
  forceClosed?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const isOpen = React.useRef(false);
  const { state, changeOpen } = useMenuRoot("context", false, (open) => {
    isOpen.current = open;
    onOpenChange?.(open);
  });
  // Close the menu before the next paint so the drag can find the row underneath.
  React.useLayoutEffect(() => {
    if (!forceClosed || !isOpen.current) return;
    // Scrolling to the focused row would put another folder under the pointer.
    state.keepScrollRef.current = true;
    state.actionsRef.current?.close();
  }, [forceClosed, state]);
  return (
    <MenuContext value={state}>
      <ContextMenuPrimitive.Root
        actionsRef={state.actionsRef}
        onOpenChange={(open, details) => changeOpen(open, details)}
        {...props}
      />
    </MenuContext>
  );
}

/** How long a touch or pen press opens the menu after, as before. */
const LONG_PRESS_MS = 700;

/**
 * Presses a trigger has taken for its long press. Triggers nest, such as an item's inside the
 * empty space's: the innermost one, whose handler runs first, takes the press, so only its menu
 * opens.
 */
const claimedPresses = new WeakSet<Event>();

/**
 * A right click that something here already handled opens nothing, as before. A long press of a
 * touch or a pen opens the menu where it presses, as before: Base UI's own long press stops the
 * touch from reaching what's around, such as a swipe that closes a panel. Lifting the finger after
 * it sends no mouse events or click, which would close the menu it just opened.
 */
function ContextMenuTrigger({
  asChild,
  children,
  onContextMenu,
  onTouchStart,
  onTouchEnd,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  ...props
}: Omit<ContextMenuPrimitive.Trigger.Props, "render"> & {
  asChild?: boolean;
  children?: React.ReactNode;
}) {
  const longPress = React.useRef<number | undefined>(undefined);
  /** Whether the press now under way opened the menu. */
  const pressOpened = React.useRef(false);
  const cancelLongPress = () => window.clearTimeout(longPress.current);
  React.useEffect(() => cancelLongPress, []);
  const unlessMouse =
    <E extends React.PointerEvent<HTMLDivElement>>(handler?: (event: E) => void) =>
    (event: E) => {
      handler?.(event);
      if (event.pointerType !== "mouse") cancelLongPress();
    };
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      onContextMenu={(event) => {
        cancelLongPress();
        onContextMenu?.(event);
        if (event.defaultPrevented) event.preventBaseUIHandler();
      }}
      onTouchStart={(event) => {
        onTouchStart?.(event);
        event.preventBaseUIHandler();
      }}
      onTouchEnd={(event) => {
        onTouchEnd?.(event);
        if (pressOpened.current) event.preventDefault();
        pressOpened.current = false;
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        if (event.pointerType === "mouse" || claimedPresses.has(event.nativeEvent)) return;
        claimedPresses.add(event.nativeEvent);
        cancelLongPress();
        pressOpened.current = false;
        const target = event.currentTarget;
        const { clientX, clientY } = event;
        longPress.current = window.setTimeout(() => {
          pressOpened.current = true;
          target.dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }),
          );
        }, LONG_PRESS_MS);
      }}
      onPointerMove={unlessMouse(onPointerMove)}
      onPointerUp={unlessMouse(onPointerUp)}
      onPointerCancel={unlessMouse(onPointerCancel)}
      {...props}
      {...asChildRender(asChild, children)}
    />
  );
}

function ContextMenuPortal({ ...props }: ContextMenuPrimitive.Portal.Props) {
  return <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />;
}

/** Opens at the pointer: to its right, lined up with its top, as before. */
function ContextMenuContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof MenuPopup>, "Positioner">) {
  return (
    <MenuPopup
      data-slot="context-menu-content"
      Positioner={ContextMenuPrimitive.Positioner}
      side="right"
      sideOffset={2}
      align="start"
      className={cn("min-w-(--context-menu-min-width)", className)}
      {...props}
    />
  );
}

function ContextMenuGroup({ ...props }: ContextMenuPrimitive.Group.Props) {
  return <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />;
}

function ContextMenuItem(props: Omit<React.ComponentProps<typeof MenuItem>, "slot">) {
  return <MenuItem slot="context-menu-item" {...props} />;
}

// A right-click menu's rows with a check mark or a dot have a gap of their own, which is a
// dropdown menu's in every template but Maia.
function ContextMenuCheckboxItem({
  className,
  ...props
}: Omit<React.ComponentProps<typeof MenuCheckboxItem>, "slot">) {
  return (
    <MenuCheckboxItem
      slot="context-menu-checkbox-item"
      className={cn("gap-(--context-menu-check-row-gap)", className)}
      {...props}
    />
  );
}

function ContextMenuRadioGroup(props: Omit<React.ComponentProps<typeof MenuRadioGroup>, "slot">) {
  return <MenuRadioGroup slot="context-menu-radio-group" {...props} />;
}

function ContextMenuRadioItem({
  className,
  ...props
}: Omit<React.ComponentProps<typeof MenuRadioItem>, "slot">) {
  return (
    <MenuRadioItem
      slot="context-menu-radio-item"
      className={cn("gap-(--context-menu-check-row-gap)", className)}
      {...props}
    />
  );
}

function ContextMenuLabel(props: Omit<React.ComponentProps<typeof MenuLabel>, "slot">) {
  return <MenuLabel slot="context-menu-label" {...props} />;
}

function ContextMenuSeparator(props: Omit<React.ComponentProps<typeof MenuSeparator>, "slot">) {
  return <MenuSeparator slot="context-menu-separator" {...props} />;
}

function ContextMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn("text-menu-shortcut text-muted-foreground ml-auto tracking-widest", className)}
      {...props}
    />
  );
}

function ContextMenuSub(props: React.ComponentProps<typeof MenuSubmenu>) {
  return <MenuSubmenu {...props} />;
}

function ContextMenuSubTrigger(props: Omit<React.ComponentProps<typeof MenuSubTrigger>, "slot">) {
  return <MenuSubTrigger slot="context-menu-sub-trigger" {...props} />;
}

/**
 * A submenu of a right-click menu is as wide as the menu itself, and keeps a floating list's usual
 * shadow in every template.
 */
function ContextMenuSubContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof MenuSubContent>, "slot">) {
  return (
    <MenuSubContent
      slot="context-menu-sub-content"
      className={cn(
        "min-w-(--context-menu-min-width) shadow-(--context-submenu-shadow)",
        className,
      )}
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
};

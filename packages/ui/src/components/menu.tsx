import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import * as React from "react";

import { cn } from "../cn";
import { UiIcon } from "../icons/UiIcon";
import { useMenuSurface } from "./menu-surface";
import { usePortalContainer } from "./portal-container";
import { asChildRender } from "./slot";

/**
 * The parts the dropdown menu and the context menu share. They keep the props callers pass:
 * `asChild`, `onOpenChange(open)`, an item's `onSelect`, which a caller cancels to keep the menu
 * open, and `onCloseAutoFocus`, which a caller cancels to move focus itself.
 */

type MenuState = {
  kind: "dropdown" | "context";
  modal: boolean;
  actionsRef: React.RefObject<MenuPrimitive.Root.Actions | null>;
  /** The dropdown's trigger, where focus goes back to. */
  triggerRef: React.RefObject<HTMLElement | null>;
  /** What had focus as the menu opened, where a context menu gives it back. */
  beforeRef: React.RefObject<Element | null>;
  /** Restore focus without scrolling when a drag closes the menu. */
  keepScrollRef: React.RefObject<boolean>;
  /** The open popup, and its `onCloseAutoFocus`. */
  popupRef: React.RefObject<HTMLElement | null>;
  closeFocusRef: React.RefObject<((event: Event) => void) | undefined>;
};

const MenuContext = React.createContext<MenuState | null>(null);

function useMenu() {
  const state = React.useContext(MenuContext);
  if (!state) throw new Error("Menu parts must be inside a DropdownMenu or a ContextMenu.");
  return state;
}

function setRef<T>(ref: React.Ref<T> | undefined, value: T) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/** Whether a press is a right click, or Ctrl and the main button, which a Mac takes as one. */
function isRightClick(event: Event | undefined) {
  return (
    event instanceof MouseEvent && (event.button === 2 || (event.button === 0 && event.ctrlKey))
  );
}

type ChangeDetails = { reason: string; event: Event | undefined };

/**
 * The state a root shares with its parts, and its `onOpenChange`, which notes a close from
 * outside the way each menu counted one: a dropdown that isn't modal, or any right click, and any
 * press or focus outside a context menu.
 */
function useMenuRoot(
  kind: MenuState["kind"],
  modal: boolean,
  onOpenChange: ((open: boolean) => void) | undefined,
) {
  const [state] = React.useState<MenuState>(() => ({
    kind,
    modal,
    actionsRef: { current: null },
    triggerRef: { current: null },
    beforeRef: { current: null },
    keepScrollRef: { current: false },
    popupRef: { current: null },
    closeFocusRef: { current: undefined },
  }));
  state.modal = modal;
  // As the menu starts to close, focus goes back as before: to a dropdown's trigger, or to what had
  // it before a context menu opened, unless a press or focus outside moved it, or
  // `onCloseAutoFocus` was cancelled. Keys typed while the menu fades out then land there.
  const giveFocusBack = (outside: boolean) => {
    const popup = state.popupRef.current;
    const handler = state.closeFocusRef.current;
    // Focus in the closing menu goes now, as it would once the menu is gone.
    const focused = document.activeElement;
    if (popup && focused instanceof HTMLElement && popup.contains(focused)) focused.blur();
    if (popup && cancelableAt(popup, "menu.focusOnClose", handler).defaultPrevented) return;
    if (outside) return;
    const back = kind === "dropdown" ? state.triggerRef.current : state.beforeRef.current;
    if (back instanceof HTMLElement) back.focus({ preventScroll: state.keepScrollRef.current });
  };
  const changeOpen = (open: boolean, details: ChangeDetails) => {
    if (open) {
      state.beforeRef.current = document.activeElement;
      state.keepScrollRef.current = false;
    } else {
      const outside =
        (details.reason === "outside-press" || details.reason === "focus-out") &&
        (kind === "context" || !modal || isRightClick(details.event));
      // After the event that closes it: a picked item's click focuses the item.
      queueMicrotask(() => giveFocusBack(outside));
    }
    onOpenChange?.(open);
  };
  return { state, changeOpen };
}

type AsChildProps<Props> = Omit<Props, "ref" | "render"> & {
  asChild?: boolean;
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
};

/** Sends a cancelable event to `handler` with `target` as its `currentTarget`. */
function cancelableAt(target: HTMLElement, name: string, handler?: (event: Event) => void) {
  const event = new CustomEvent(name, { bubbles: false, cancelable: true });
  if (!handler) return event;
  target.addEventListener(name, handler);
  target.dispatchEvent(event);
  target.removeEventListener(name, handler);
  return event;
}

/** Where a menu is too tall for the window, it stops at the window's edge and scrolls inside. */
const POPUP_CLASS =
  "max-h-(--available-height) overflow-x-hidden overflow-y-auto nido-motion-fast data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 rounded-menu shadow-(--menu-shadow) z-50 min-w-(--menu-min-width) origin-(--transform-origin) border-(length:--menu-border-width) border-(--menu-edge) p-(--menu-padding) outline-none";

type Placement = Pick<
  MenuPrimitive.Positioner.Props,
  "side" | "sideOffset" | "align" | "alignOffset" | "collisionPadding" | "anchor"
>;

type PopupProps = Omit<MenuPrimitive.Popup.Props, "finalFocus"> &
  Placement & {
    /**
     * `false` leaves focus where it was, for a menu opened by resting the pointer on its trigger.
     * Base UI's popup reads it, though its types leave it out.
     */
    initialFocus?: boolean | undefined;
    /** Runs as the menu starts to close; cancel it to choose where focus goes back to. */
    onCloseAutoFocus?: (event: Event) => void;
    /** The context menu's positioner, which places it at the pointer. */
    Positioner?: React.ComponentType<MenuPrimitive.Positioner.Props>;
  };

/** Tab stays in an open menu, as before: Escape, a pick or a click outside closes it. */
function keepTab<T extends React.KeyboardEvent & { preventBaseUIHandler(): void }>(
  onKeyDown?: (event: T) => void,
) {
  return (event: T) => {
    if (event.key === "Tab") {
      event.preventDefault();
      event.preventBaseUIHandler();
    }
    onKeyDown?.(event);
  };
}

const COLLISION_AVOIDANCE = { side: "flip", align: "shift", fallbackAxisSide: "none" } as const;
/** A context menu that fits on neither side of the pointer, as on a phone, opens below it. */
const CONTEXT_COLLISION_AVOIDANCE = { ...COLLISION_AVOIDANCE, fallbackAxisSide: "end" } as const;

/** A menu's portal, positioner and popup, placed as before. */
function MenuPopup({
  side,
  sideOffset = 0,
  align = "center",
  alignOffset = 0,
  collisionPadding = 0,
  anchor,
  onCloseAutoFocus,
  Positioner = MenuPrimitive.Positioner,
  className,
  ref,
  onKeyDown,
  ...props
}: PopupProps) {
  const { kind, popupRef, closeFocusRef } = useMenu();
  const surface = useMenuSurface();
  React.useLayoutEffect(() => {
    closeFocusRef.current = onCloseAutoFocus;
  });
  const setPopup = React.useCallback(
    (element: HTMLElement | null) => {
      if (element) popupRef.current = element;
      setRef(ref, element);
    },
    [popupRef, ref],
  );

  return (
    <MenuPrimitive.Portal
      container={usePortalContainer()}
      // A context menu lets the page take presses while it's open, as before: Base UI's always
      // covers the page with a backdrop, which stops a right click from opening another menu.
      className={kind === "context" ? "[&>[data-base-ui-inert]]:pointer-events-none" : undefined}
    >
      <Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        anchor={anchor}
        // Where it doesn't fit, a menu flips to the other side and slides along its trigger or the
        // pointer, as before. Base UI's would line a dropdown up with the trigger's other edge,
        // and slide a context menu sideways instead of flipping it.
        collisionAvoidance={kind === "context" ? CONTEXT_COLLISION_AVOIDANCE : COLLISION_AVOIDANCE}
        positionMethod="fixed"
        className="z-50 min-w-max"
      >
        <MenuPrimitive.Popup
          ref={setPopup}
          finalFocus={false}
          {...surface}
          className={cn(POPUP_CLASS, surface.className, className)}
          onKeyDown={keepTab(onKeyDown)}
          {...props}
        />
      </Positioner>
    </MenuPrimitive.Portal>
  );
}

/** Closes the whole menu after an item's `onSelect`, unless the caller cancelled it. */
function useSelect(onSelect: ((event: Event) => void) | undefined) {
  const { actionsRef } = useMenu();
  return (element: HTMLElement) => {
    if (cancelableAt(element, "menu.itemSelect", onSelect).defaultPrevented) return;
    actionsRef.current?.close();
  };
}

const ITEM_CLASS =
  "text-menu font-(--menu-row-weight) [--ui-icon-size:var(--menu-icon-size)] focus:bg-accent focus:text-accent-foreground rounded-menu-item relative flex min-h-(--menu-row-min-height) items-center gap-(--menu-row-gap) outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--menu-icon-size)";

type ItemProps = AsChildProps<Omit<MenuPrimitive.Item.Props, "onSelect">> & {
  /** Runs as the item is picked; cancel it to keep the menu open. */
  onSelect?: (event: Event) => void;
  inset?: boolean;
  variant?: "default" | "destructive";
  slot: string;
};

function MenuItem({
  asChild,
  children,
  className,
  inset,
  variant = "default",
  onSelect,
  onClick,
  slot,
  ...props
}: ItemProps) {
  const select = useSelect(onSelect);
  return (
    <MenuPrimitive.Item
      data-slot={slot}
      data-inset={inset}
      data-variant={variant}
      closeOnClick={false}
      className={cn(
        ITEM_CLASS,
        "data-[variant=destructive]:text-destructive-text data-[variant=destructive]:focus:text-destructive-text [&_svg:not([class*='text-'])]:text-muted-foreground data-[variant=destructive]:*:[svg]:text-destructive-text! px-(--menu-row-padding-x) py-(--menu-row-padding-y) data-[inset]:pl-(--menu-row-inset) data-[variant=destructive]:focus:bg-(--destructive-tint)",
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        select(event.currentTarget);
      }}
      {...props}
      {...asChildRender(asChild, children)}
    />
  );
}

type CheckboxItemProps = Omit<
  MenuPrimitive.CheckboxItem.Props,
  "onCheckedChange" | "closeOnClick" | "onSelect"
> & {
  onCheckedChange?(checked: boolean): void;
  onSelect?: (event: Event) => void;
  slot: string;
};

function MenuCheckboxItem({
  className,
  children,
  onCheckedChange,
  onSelect,
  onClick,
  slot,
  ...props
}: CheckboxItemProps) {
  const select = useSelect(onSelect);
  return (
    <MenuPrimitive.CheckboxItem
      data-slot={slot}
      closeOnClick={false}
      className={cn(
        ITEM_CLASS,
        "py-(--menu-check-row-padding-y) pr-(--select-row-padding-end) pl-(--menu-row-padding-x) leading-(--menu-check-line)",
        className,
      )}
      onCheckedChange={(checked) => onCheckedChange?.(checked)}
      onClick={(event) => {
        onClick?.(event);
        select(event.currentTarget);
      }}
      {...props}
    >
      <span className="pointer-events-none absolute right-(--menu-check-inset) flex size-(--menu-check-size) items-center justify-center">
        <MenuPrimitive.CheckboxItemIndicator>
          <UiIcon icon="ui.menu.checked" />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

function MenuRadioGroup({
  onValueChange,
  slot,
  ...props
}: Omit<MenuPrimitive.RadioGroup.Props, "onValueChange"> & {
  onValueChange?(value: string): void;
  slot: string;
}) {
  return (
    <MenuPrimitive.RadioGroup
      data-slot={slot}
      onValueChange={(value: unknown) => {
        if (typeof value === "string") onValueChange?.(value);
      }}
      {...props}
    />
  );
}

type RadioItemProps = Omit<MenuPrimitive.RadioItem.Props, "closeOnClick" | "onSelect"> & {
  onSelect?: (event: Event) => void;
  /** The chosen row's mark: a dot, or a check where the choice is drawn with one. */
  indicator?: "dot" | "check";
  slot: string;
};

function MenuRadioItem({
  className,
  children,
  onSelect,
  onClick,
  indicator = "dot",
  slot,
  ...props
}: RadioItemProps) {
  const select = useSelect(onSelect);
  return (
    <MenuPrimitive.RadioItem
      data-slot={slot}
      closeOnClick={false}
      className={cn(
        ITEM_CLASS,
        "py-(--menu-check-row-padding-y) pr-(--select-row-padding-end) pl-(--menu-row-padding-x) leading-(--menu-check-line)",
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        select(event.currentTarget);
      }}
      {...props}
    >
      <span className="pointer-events-none absolute right-(--menu-check-inset) flex size-(--menu-check-size) items-center justify-center">
        <MenuPrimitive.RadioItemIndicator>
          {indicator === "check" ? (
            <UiIcon icon="ui.menu.checked" size={16} />
          ) : (
            <UiIcon icon="ui.menu.radio" size={14} />
          )}
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

/** A heading in a menu, anywhere in it, as before (a group's label needs a group around it). */
function MenuLabel({
  className,
  inset,
  slot,
  ...props
}: React.ComponentProps<"div"> & { inset?: boolean; slot: string }) {
  return (
    <div
      data-slot={slot}
      data-inset={inset}
      className={cn(
        "text-menu-sm text-muted-foreground px-(--menu-row-padding-x) py-(--menu-label-padding-y) font-(--menu-label-weight) data-[inset]:pl-(--menu-row-inset)",
        className,
      )}
      {...props}
    />
  );
}

function MenuSeparator({
  className,
  slot,
  ...props
}: MenuPrimitive.Separator.Props & { slot: string }) {
  return (
    <MenuPrimitive.Separator
      data-slot={slot}
      className={cn(
        "bg-border -mx-(--menu-padding) my-(--menu-separator-margin-y) h-px",
        className,
      )}
      {...props}
    />
  );
}

function MenuSubmenu({
  onOpenChange,
  ...props
}: Omit<MenuPrimitive.SubmenuRoot.Props, "onOpenChange"> & {
  onOpenChange?(open: boolean): void;
}) {
  return <MenuPrimitive.SubmenuRoot onOpenChange={(open) => onOpenChange?.(open)} {...props} />;
}

function MenuSubTrigger({
  className,
  inset,
  children,
  slot,
  ...props
}: MenuPrimitive.SubmenuTrigger.Props & { inset?: boolean; slot: string }) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot={slot}
      data-inset={inset}
      className={cn(
        "text-menu focus:bg-accent focus:text-accent-foreground data-popup-open:bg-accent data-popup-open:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground rounded-menu-item flex min-h-(--menu-row-min-height) items-center gap-(--submenu-trigger-gap) px-(--menu-row-padding-x) py-(--menu-row-padding-y) leading-(--menu-check-line) font-(--menu-row-weight) outline-hidden select-none [--ui-icon-size:var(--menu-icon-size)] data-[inset]:pl-(--menu-row-inset) [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-(--menu-icon-size)",
        className,
      )}
      {...props}
    >
      {children}
      <UiIcon icon="ui.menu.submenu" className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

/** A submenu's list: beside its item, lined up with its top, as before. */
function MenuSubContent({
  className,
  slot,
  onKeyDown,
  ...props
}: MenuPrimitive.Popup.Props & { slot: string }) {
  const surface = useMenuSurface();
  return (
    <MenuPrimitive.Portal container={usePortalContainer()}>
      <MenuPrimitive.Positioner
        side="right"
        sideOffset={0}
        align="start"
        alignOffset={0}
        collisionPadding={0}
        positionMethod="fixed"
        className="z-50 min-w-max"
      >
        <MenuPrimitive.Popup
          data-slot={slot}
          {...surface}
          className={cn(
            POPUP_CLASS,
            surface.className,
            "min-w-(--submenu-min-width) shadow-(--submenu-shadow)",
            className,
          )}
          onKeyDown={keepTab(onKeyDown)}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export {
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
  setRef,
  useMenu,
  useMenuRoot,
};
export type { AsChildProps };

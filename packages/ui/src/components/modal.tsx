import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import * as React from "react";

import { asChildRender } from "./slot";

/**
 * The parts the Dialog and the Sheet share. They take `asChild` and `onOpenChange(open)`, and a
 * caller can cancel `onOpenAutoFocus` or `onCloseAutoFocus` to move focus itself.
 */

type ModalState = {
  actionsRef: React.RefObject<DialogPrimitive.Root.Actions | null>;
  triggerRef: React.RefObject<HTMLElement | null>;
};

const ModalContext = React.createContext<ModalState | null>(null);

function useModal() {
  const state = React.useContext(ModalContext);
  if (!state) throw new Error("Dialog parts must be inside a Dialog or a Sheet.");
  return state;
}

function setRef<T>(ref: React.Ref<T> | undefined, value: T) {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

type RootProps = Omit<DialogPrimitive.Root.Props, "onOpenChange"> & {
  onOpenChange?(open: boolean): void;
};

function ModalRoot({ onOpenChange, ...props }: RootProps) {
  const [state] = React.useState<ModalState>(() => ({
    actionsRef: { current: null },
    triggerRef: { current: null },
  }));
  const changeOpen: DialogPrimitive.Root.Props["onOpenChange"] = (open, details) => {
    // The popup closes on Escape itself (see `ModalPopup`), and Escape still reaches the page.
    if (!open && details.reason === "escape-key") {
      details.cancel();
      details.allowPropagation();
      return;
    }
    // Focus leaving doesn't close it: the popup brings focus back instead (see `ModalPopup`).
    if (!open && details.reason === "focus-out") {
      details.cancel();
      return;
    }
    onOpenChange?.(open);
  };
  return (
    <ModalContext value={state}>
      <DialogPrimitive.Root actionsRef={state.actionsRef} onOpenChange={changeOpen} {...props} />
    </ModalContext>
  );
}

type AsChildProps<Props> = Omit<Props, "ref" | "render"> & {
  asChild?: boolean;
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
};

function ModalTrigger({
  asChild,
  children,
  ref,
  ...props
}: AsChildProps<DialogPrimitive.Trigger.Props>) {
  const { triggerRef } = useModal();
  const setTrigger = React.useCallback(
    (element: HTMLElement | null) => {
      triggerRef.current = element;
      setRef(ref, element);
    },
    [triggerRef, ref],
  );
  return (
    <DialogPrimitive.Trigger ref={setTrigger} {...props} {...asChildRender(asChild, children)} />
  );
}

function ModalClose({
  asChild,
  children,
  ...props
}: Omit<DialogPrimitive.Close.Props, "render"> & {
  asChild?: boolean;
  children?: React.ReactNode;
}) {
  return <DialogPrimitive.Close {...props} {...asChildRender(asChild, children)} />;
}

/** Elements a Tab press reaches inside `container`, in order. Links are left out. */
function tabbables(container: HTMLElement) {
  const found: HTMLElement[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) => {
      if (!(node instanceof HTMLElement)) return NodeFilter.FILTER_SKIP;
      const hiddenInput = node instanceof HTMLInputElement && node.type === "hidden";
      if (node.matches(":disabled") || node.hidden || hiddenInput) return NodeFilter.FILTER_SKIP;
      return node.tabIndex >= 0 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  while (walker.nextNode()) {
    if (walker.currentNode instanceof HTMLElement && walker.currentNode.tagName !== "A") {
      found.push(walker.currentNode);
    }
  }
  return found;
}

/** Open popups, the last one on top. */
const openPopups: HTMLElement[] = [];
const openListeners = new Set<() => void>();
const openChanged = () => openListeners.forEach((listener) => listener());

/** Whether a dialog or a sheet is open. */
function useModalOpen(): boolean {
  return React.useSyncExternalStore(
    (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
    () => openPopups.length > 0,
  );
}

/** Sends a cancelable event to `handler` with `target` as its `currentTarget`. */
function cancelableAt(target: HTMLElement, name: string, handler?: (event: Event) => void) {
  const event = new CustomEvent(name, { bubbles: false, cancelable: true });
  if (!handler) return event;
  target.addEventListener(name, handler);
  target.dispatchEvent(event);
  target.removeEventListener(name, handler);
  return event;
}

type PopupProps = Omit<DialogPrimitive.Popup.Props, "initialFocus" | "finalFocus"> & {
  /** Runs as the popup opens; cancel it to choose where focus starts. */
  onOpenAutoFocus?: (event: Event) => void;
  /** Runs once the popup is gone; cancel it to choose where focus goes back to. */
  onCloseAutoFocus?: (event: Event) => void;
  /**
   * Override the default close action. The focused control gets the first chance to handle Escape.
   */
  onEscape?: () => void;
};

/**
 * The popup moves focus itself: to the first element a Tab press reaches, else itself, as it
 * opens, and back to the trigger once it's gone.
 *
 * It closes on Escape pressed inside it, or with nothing focused while it's on top, before anything
 * inside sees the key, so an open tooltip can't hold it open. Escape in a menu or list open over it
 * closes only that.
 *
 * While it's on top, focus that lands on the page behind it comes back. A menu or list opened over
 * it keeps focus, because Base UI marks only what was there before the popup.
 */
function ModalPopup({
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscape,
  onKeyDown,
  ref,
  ...props
}: PopupProps) {
  const { actionsRef, triggerRef } = useModal();
  const popupRef = React.useRef<HTMLElement | null>(null);
  const setPopup = React.useCallback(
    (element: HTMLElement | null) => {
      popupRef.current = element;
      setRef(ref, element);
    },
    [ref],
  );
  const onOpen = React.useEffectEvent((popup: HTMLElement) => {
    const before = document.activeElement;
    if (popup.contains(before)) return;
    if (cancelableAt(popup, "modal.focusOnOpen", onOpenAutoFocus).defaultPrevented) return;
    for (const element of tabbables(popup)) {
      element.focus({ preventScroll: true });
      if (element instanceof HTMLInputElement) element.select();
      if (document.activeElement !== before) return;
    }
    popup.focus({ preventScroll: true });
  });
  const onClose = React.useEffectEvent((popup: HTMLElement) => {
    if (cancelableAt(popup, "modal.focusOnClose", onCloseAutoFocus).defaultPrevented) return;
    triggerRef.current?.focus();
  });

  /** Return false to let the focused control handle Escape before the popup's handler runs. */
  const escape = React.useEffectEvent((inside: boolean) => {
    if (onEscape && inside) return false;
    if (onEscape) onEscape();
    else actionsRef.current?.close();
    return true;
  });

  React.useEffect(() => {
    const popup = popupRef.current;
    if (!popup) return;
    onOpen(popup);
    return () => {
      // Only once it's gone: a remount, as in Strict Mode, leaves it in the page.
      setTimeout(() => {
        if (!popup.isConnected) onClose(popup);
      }, 0);
    };
  }, []);

  React.useEffect(() => {
    const popup = popupRef.current;
    if (!popup) return;
    openPopups.push(popup);
    openChanged();
    // The portal holds the popup and the focus guards on either side of it.
    const portal = popup.parentElement ?? popup;
    let lastFocused: HTMLElement = popup;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || popup.hasAttribute("data-closed")) return;
      // A dialog opened from this one gets its own portal inside this portal: its keys are its own.
      const inside =
        event.target instanceof Element && event.target.closest("[data-base-ui-portal]") === portal;
      const onTop = event.target === document.body && openPopups.at(-1) === popup;
      if (!inside && !onTop) return;
      // Handled here: what listens for Escape on the page, such as Restore, leaves it alone.
      if (escape(inside)) event.preventDefault();
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (popup.contains(target)) {
        lastFocused = target;
        return;
      }
      if (openPopups.at(-1) !== popup || popup.hasAttribute("data-closed")) return;
      if (!target.closest("[data-base-ui-inert]")) return;
      (lastFocused.isConnected ? lastFocused : popup).focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onKeyDown, { capture: true });
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown, { capture: true });
      document.removeEventListener("focusin", onFocusIn);
      openPopups.splice(openPopups.indexOf(popup), 1);
      openChanged();
    };
  }, []);

  return (
    <DialogPrimitive.Popup
      ref={setPopup}
      initialFocus={false}
      finalFocus={false}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!onEscape || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        // Ignore Escape from a nested dialog. React can send its key events to this popup too.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        onEscape();
      }}
      {...props}
    />
  );
}

export { ModalClose, ModalPopup, ModalRoot, ModalTrigger, tabbables, useModalOpen };

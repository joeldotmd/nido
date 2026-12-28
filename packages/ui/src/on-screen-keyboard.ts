import { useSyncExternalStore } from "react";

/**
 * Use the same minimum height in CSS pixels for keyboard overlays and changes in viewport
 * height so a short toolbar doesn't count as an on-screen keyboard.
 */
export const KEYBOARD_MIN_HEIGHT = 150;

/** Input types that take no typing, so focusing one opens no keyboard. */
const NO_TYPING = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** Whether `element` takes typing: a text field or area, or editable content. */
export function takesTyping(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable) return true;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly && !element.disabled;
  if (element instanceof HTMLInputElement) {
    return !element.readOnly && !element.disabled && !NO_TYPING.has(element.type);
  }
  return false;
}

/**
 * Whether the keyboard was open at the last look. Once open, it stays open wherever focus goes
 * until the visible part is whole again: a press on a button takes focus from the text first, and
 * what sits above the keyboard must stay under the press until it ends.
 */
let wasOpen = false;

/**
 * Whether an on-screen keyboard is open now: the visual viewport is at least a keyboard's height
 * shorter than the window, and something that takes typing has focus or had it when that began.
 * Zooming in shrinks the visual viewport too, so its height is counted at its zoom. A hardware
 * keyboard shrinks nothing, so it doesn't count.
 */
export function onScreenKeyboardOpen(): boolean {
  const viewport = window.visualViewport;
  const shortened =
    !!viewport && window.innerHeight - viewport.height * viewport.scale >= KEYBOARD_MIN_HEIGHT;
  wasOpen = shortened && (wasOpen || takesTyping(document.activeElement));
  return wasOpen;
}

/**
 * How far below the window's top the visible part of the page starts while an on-screen keyboard
 * is open, in CSS pixels; 0 while it's closed. A browser may scroll the page under the keyboard,
 * which moves anything fixed to the window's top out of sight by this much.
 */
export function onScreenKeyboardTop(): number {
  return onScreenKeyboardOpen() ? Math.max(0, window.visualViewport?.offsetTop ?? 0) : 0;
}

/**
 * What an open on-screen keyboard covers at the window's bottom, in CSS pixels; 0 while it's
 * closed. Something fixed this far up from the bottom sits right above the keyboard.
 */
export function onScreenKeyboardHeight(): number {
  const viewport = window.visualViewport;
  if (!viewport || !onScreenKeyboardOpen()) return 0;
  return Math.max(0, window.innerHeight - (viewport.offsetTop + viewport.height));
}

/** Calls `change` whenever the keyboard may have opened, closed or moved the visible part. */
function subscribe(change: () => void): () => void {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", change);
  viewport?.addEventListener("scroll", change);
  document.addEventListener("focusin", change);
  document.addEventListener("focusout", change);
  return () => {
    viewport?.removeEventListener("resize", change);
    viewport?.removeEventListener("scroll", change);
    document.removeEventListener("focusin", change);
    document.removeEventListener("focusout", change);
  };
}

export function useOnScreenKeyboard(): boolean {
  return useSyncExternalStore(subscribe, onScreenKeyboardOpen, () => false);
}

/** `onScreenKeyboardTop()`, following the keyboard and the page's scroll under it. */
export function useOnScreenKeyboardTop(): number {
  return useSyncExternalStore(subscribe, onScreenKeyboardTop, () => 0);
}

/** `onScreenKeyboardHeight()`, following the keyboard and the page's scroll under it. */
export function useOnScreenKeyboardHeight(): number {
  return useSyncExternalStore(subscribe, onScreenKeyboardHeight, () => 0);
}

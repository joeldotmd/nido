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

const TOUCH_SCREEN = "(pointer: coarse)";

/**
 * How long a keyboard may take to close after the text loses focus, in milliseconds. If the page
 * is still short after that, its window was made shorter, as in split screen.
 */
const CLOSES_WITHIN = 1000;

/** When the last look first found no text in focus, or null while text has focus. */
let leftTextAt: number | null = null;

/** Page dimensions and screen height before the keyboard opened. */
let whole: { width: number; height: number; screen: number } | null = null;

/**
 * Estimate the screen height in the current orientation. Some browsers report the same width and
 * height after rotation.
 */
function screenHeight(width: number): number {
  const short = Math.min(screen.width, screen.height);
  return width > short ? short : Math.max(screen.width, screen.height);
}

/**
 * With `interactive-widget=resizes-content`, the keyboard can shrink the page and the visual
 * viewport together. Compare the page height with its previous height on touch screens only, so
 * resizing a desktop window doesn't count as opening the keyboard.
 */
function pageShortened(): boolean {
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  const now = { width, height, screen: screenHeight(width) };
  if (takesTyping(document.activeElement)) leftTextAt = null;
  else leftTextAt ??= performance.now();
  const typing = leftTextAt === null || (wasOpen && performance.now() - leftTextAt < CLOSES_WITHIN);
  if (whole === null || (!typing && height !== whole.height)) whole = now;
  else if (width !== whole.width) {
    // After rotation, assume the browser bars still take up roughly the same height.
    const expected = typing ? whole.height + now.screen - whole.screen : height;
    whole = { ...now, height: Math.max(height, expected) };
  } else if (height > whole.height) whole = now;
  return whole.height - height >= KEYBOARD_MIN_HEIGHT && window.matchMedia(TOUCH_SCREEN).matches;
}

/**
 * Detect a keyboard when the page shrinks or the keyboard covers part of it while a text field or
 * editor has focus. Allow focus to move while the keyboard stays open. Account for zoom so pinching
 * to zoom doesn't count as opening the keyboard.
 */
export function onScreenKeyboardOpen(): boolean {
  const viewport = window.visualViewport;
  const covered =
    !!viewport && window.innerHeight - viewport.height * viewport.scale >= KEYBOARD_MIN_HEIGHT;
  const shortened = pageShortened() || covered;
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
 * Return the height of the overlap between the keyboard and the page in CSS pixels. Return 0 when
 * the keyboard is closed or the browser has already resized the page.
 */
export function onScreenKeyboardHeight(): number {
  const viewport = window.visualViewport;
  if (!viewport || !onScreenKeyboardOpen() || pageShortened()) return 0;
  return Math.max(0, window.innerHeight - (viewport.offsetTop + viewport.height));
}

/**
 * Return the full keyboard height in CSS pixels, whether the keyboard covers the page or shrinks
 * the viewport. Return 0 when closed.
 */
export function onScreenKeyboardFullHeight(): number {
  const viewport = window.visualViewport;
  if (!viewport || !onScreenKeyboardOpen()) return 0;
  if (pageShortened() && whole) return whole.height - document.documentElement.clientHeight;
  return Math.max(0, window.innerHeight - viewport.height * viewport.scale);
}

/**
 * Return the bottom of the space above the keyboard, measured from the top of the window. Return
 * the window's height when the keyboard is closed or the browser has already resized the page.
 */
const onScreenKeyboardBottom = () => window.innerHeight - onScreenKeyboardHeight();

/** Calls `change` whenever the keyboard may have opened, closed or moved the visible part. */
function subscribe(change: () => void): () => void {
  const viewport = window.visualViewport;
  let closing: ReturnType<typeof setTimeout> | undefined;
  // Look again once a keyboard has had time to close.
  const left = () => {
    clearTimeout(closing);
    closing = setTimeout(change, CLOSES_WITHIN + 50);
    change();
  };
  window.addEventListener("resize", change);
  viewport?.addEventListener("resize", change);
  viewport?.addEventListener("scroll", change);
  document.addEventListener("focusin", change);
  document.addEventListener("focusout", left);
  return () => {
    window.removeEventListener("resize", change);
    viewport?.removeEventListener("resize", change);
    viewport?.removeEventListener("scroll", change);
    document.removeEventListener("focusin", change);
    document.removeEventListener("focusout", left);
    clearTimeout(closing);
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

/** Track the full keyboard height as it changes. */
export function useOnScreenKeyboardFullHeight(): number {
  return useSyncExternalStore(subscribe, onScreenKeyboardFullHeight, () => 0);
}

/** `onScreenKeyboardBottom()`, following the keyboard and the window's height. */
export function useOnScreenKeyboardBottom(): number {
  return useSyncExternalStore(subscribe, onScreenKeyboardBottom, () => 0);
}

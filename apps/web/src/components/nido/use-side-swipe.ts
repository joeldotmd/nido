import { useRef, type TouchEvent } from "react";
import { isTyping } from "./use-show-hidden";

// An element that uses sideways drags itself, such as Preview's frame, carries this: a swipe that
// starts in it never opens or closes a panel.
const SIDEWAYS_DRAGS = "data-sideways-drags";

// A Page carries this: it can be typed in, but its lines take no sideways drag of their own, so a
// swipe across it still opens the sidebar. Selected text and a table that scrolls sideways in it
// keep their swipes.
const SWIPE_THROUGH = "[data-swipe-through]";

/** A text field, where a sideways drag moves the cursor or selects: not a Page. */
const isTextField = (element: Element | null) =>
  isTyping(element) && element?.closest(SWIPE_THROUGH) === null;

// In CSS pixels: a touch has to move SLOP before it counts as a swipe in any direction, and
// DISTANCE sideways to be one.
const SLOP = 10;
const DISTANCE = 64;

/** Which way a swipe goes: left to right, or right to left. */
export type SwipeDirection = "right" | "left";

/**
 * Touch handlers that run `onSwipe` after a one-finger, mostly sideways swipe in `direction`; with
 * null they do nothing. A swipe never takes over another sideways action: it doesn't start in a
 * text field or while typing in one, in anything that scrolls sideways or uses sideways drags
 * itself, or while text is selected.
 */
export function useSideSwipe(direction: SwipeDirection, onSwipe: (() => void) | null) {
  const start = useRef<{ x: number; y: number; sideways: boolean } | null>(null);
  const sign = direction === "right" ? 1 : -1;
  // How far the touch went in the swipe's direction, and across it.
  const moved = (touch: { clientX: number; clientY: number }, from: { x: number; y: number }) => ({
    along: (touch.clientX - from.x) * sign,
    across: Math.abs(touch.clientY - from.y),
  });

  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      const touch = event.touches[0];
      // A second finger ends the swipe: it's a pinch now.
      start.current =
        onSwipe &&
        touch &&
        event.touches.length === 1 &&
        startsSwipe(event.target, event.currentTarget)
          ? { x: touch.clientX, y: touch.clientY, sideways: false }
          : null;
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      const from = start.current;
      const touch = event.touches[0];
      if (!from) return;
      // Stop tracking the swipe if another gesture, such as a row drag, has claimed this touch.
      if (event.defaultPrevented) {
        start.current = null;
        return;
      }
      if (from.sideways) return;
      if (!touch || event.touches.length !== 1) {
        start.current = null;
        return;
      }
      // Decide once, when the touch first moves: a page scrolling up or down isn't a swipe.
      const { along, across } = moved(touch, from);
      if (Math.hypot(along, across) < SLOP) return;
      if (along > 2 * across) from.sideways = true;
      else start.current = null;
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      const from = start.current;
      start.current = null;
      const touch = event.changedTouches[0];
      // A long press selects text, so a selection now means the touch was selecting.
      if (!from?.sideways || !touch || event.touches.length > 0 || textSelected()) return;
      const { along, across } = moved(touch, from);
      if (along >= DISTANCE && along > 2 * across) onSwipe?.();
    },
    onTouchCancel() {
      start.current = null;
    },
  };
}

function startsSwipe(target: EventTarget, area: HTMLElement): boolean {
  // React passes on touches in portals drawn from inside the area, such as a menu's.
  if (!(target instanceof Element) || !area.contains(target)) return false;
  if (isTextField(document.activeElement) || textSelected()) return false;
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (isTextField(element) || element.hasAttribute(SIDEWAYS_DRAGS)) return false;
    const style = getComputedStyle(element);
    // An element that keeps sideways touches for itself, such as a slider or a timeline.
    if (!/auto|manipulation|pan-x/.test(style.touchAction)) return false;
    const scrolls = style.overflowX === "auto" || style.overflowX === "scroll";
    if (scrolls && element.scrollWidth > element.clientWidth) return false;
    if (element === area) break;
  }
  return true;
}

function textSelected(): boolean {
  const selection = document.getSelection();
  return selection !== null && !selection.isCollapsed;
}

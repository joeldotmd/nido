import type { Editor } from "@tiptap/react";
import type { SuggestionMount } from "@tiptap/suggestion";
import { useLayoutEffect, type RefObject } from "react";

/** How far above a phone's menu the typed trigger stays. */
const KEEP_ABOVE = 8;

/** The box `element` scrolls in: its nearest ancestor that can scroll up and down. */
export function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === "auto" || overflowY === "scroll") return at;
  }
  return document.scrollingElement;
}

/** Track each caller's extra space and the page's original bottom padding and transition. */
const roomsAtEnd = new WeakMap<
  HTMLElement,
  { rooms: Set<{ room: number }>; padding: number; paddingBottom: string; transition: string }
>();

/**
 * Add bottom padding immediately so the page can scroll. With reduced motion,
 * index.css applies a 1ms transition that would delay the change.
 * Return a function that removes only this caller's padding. Restore the original
 * padding and transition once all callers have released their space.
 */
export function addRoomAtEnd(page: HTMLElement, room: number): () => void {
  const { style } = page;
  const padding = () => Number.parseFloat(getComputedStyle(page).paddingBottom) || 0;
  const added = roomsAtEnd.get(page) ?? {
    rooms: new Set(),
    padding: padding(),
    paddingBottom: style.paddingBottom,
    transition: style.transitionProperty,
  };
  roomsAtEnd.set(page, added);
  const setPadding = () => {
    const total = [...added.rooms].reduce((sum, each) => sum + each.room, added.padding);
    style.paddingBottom = `${total}px`;
  };
  const mine = { room };
  added.rooms.add(mine);
  style.transitionProperty = "none";
  setPadding();
  return () => {
    if (!added.rooms.delete(mine)) return;
    if (added.rooms.size > 0) {
      setPadding();
      return;
    }
    roomsAtEnd.delete(page);
    style.paddingBottom = added.paddingBottom;
    // Read the computed padding so the browser applies it before transitions resume.
    padding();
    style.transitionProperty = added.transition;
  };
}

/** Gaps around a menu placed by `mountAt`: from its line, from the window's edge, and to the left. */
const UNDER = 6;
const EDGE = 8;
const LEFT = 8;

/**
 * Places a menu under the cursor at `rect()`, or above it where there's no room below, and keeps it
 * there as the page scrolls. A typed trigger's menu is placed by its plugin; this is for one opened
 * without typing.
 */
export const mountAt =
  (rect: () => DOMRect): SuggestionMount =>
  (element, { onPosition } = {}) => {
    const place = () => {
      const at = rect();
      const { width, height } = element.getBoundingClientRect();
      const below = at.bottom + UNDER;
      const fits = below + height <= window.innerHeight - EDGE;
      const above = Math.max(EDGE, at.top - UNDER - height);
      const x = Math.max(EDGE, Math.min(at.left - LEFT, window.innerWidth - EDGE - width));
      const placement = fits ? "bottom-start" : "top-start";
      onPosition?.({ x, y: fits ? below : above, placement, strategy: "fixed" });
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(element);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    window.addEventListener("resize", place);
    return () => {
      resized.disconnect();
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
    };
  };

/**
 * On a phone, scrolls the Page so what's typed, at `typed()`, stays in sight above `panel`. A Page
 * too short to scroll that far gets room added at its end while the menu is open. If the menu
 * leaves too little room, what's typed stays at the top of the Page's view. It runs again when
 * `changed` does, as when the menu grows.
 */
export function useTypedInSight(
  editor: Editor,
  phone: boolean,
  panel: RefObject<HTMLElement | null>,
  typed: () => DOMRect | null,
  changed: unknown,
) {
  useLayoutEffect(() => {
    const shown = panel.current;
    const rect = typed();
    const page = editor.view.dom;
    const scroller = scrollerOf(page);
    if (!phone || !shown || !rect || !scroller) return;
    // Never so far that what's typed goes up out of the Page's view, when the menu leaves too
    // little room above it.
    const over = Math.min(
      rect.bottom + KEEP_ABOVE - shown.getBoundingClientRect().top,
      rect.top - Math.max(0, scroller.getBoundingClientRect().top),
    );
    if (over <= 0) return;
    // What can't be scrolled, and the gap under a Page that ends above the box's bottom.
    const gap = scroller.getBoundingClientRect().bottom - page.getBoundingClientRect().bottom;
    const unscrolled = over - (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
    const short = unscrolled > 0 ? unscrolled + Math.max(0, gap) : 0;
    const removeRoom = short > 0 ? addRoomAtEnd(page, Math.ceil(short)) : undefined;
    scroller.scrollBy({ top: over });
    return removeRoom;
  }, [editor, phone, panel, typed, changed]);
}

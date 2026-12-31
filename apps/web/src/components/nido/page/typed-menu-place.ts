import type { Editor } from "@tiptap/react";
import type { SuggestionMount } from "@tiptap/suggestion";
import { useLayoutEffect, useSyncExternalStore, type RefObject } from "react";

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

/** The bottom of the part of the window the page shows in, above an on-screen keyboard. */
function visibleBottom() {
  const viewport = window.visualViewport;
  return viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
}

function subscribeViewport(change: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", change);
  viewport?.addEventListener("scroll", change);
  window.addEventListener("resize", change);
  return () => {
    viewport?.removeEventListener("resize", change);
    viewport?.removeEventListener("scroll", change);
    window.removeEventListener("resize", change);
  };
}

/**
 * Where a menu opened by typing sits on a phone: its bottom at the bottom of what shows above the
 * keyboard.
 */
export const useVisibleBottom = () =>
  useSyncExternalStore(subscribeViewport, visibleBottom, () => 0);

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
    const padding = page.style.paddingBottom;
    if (short > 0) {
      const now = Number.parseFloat(getComputedStyle(page).paddingBottom) || 0;
      page.style.paddingBottom = `${now + Math.ceil(short)}px`;
    }
    scroller.scrollBy({ top: over });
    return () => {
      if (short > 0) page.style.paddingBottom = padding;
    };
  }, [editor, phone, panel, typed, changed]);
}

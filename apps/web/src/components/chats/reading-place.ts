import { footerSpace, roomAboveFooter } from "../nido/use-floating-footer";
import { firstBelow } from "../nido/use-tab-scroll";

/**
 * Anchor the text in the middle of the view or the row the reader clicked.
 * When a picture loads above the middle, text above the picture may move up.
 */
export function readingPlace(scroller: HTMLElement): ReadingPlace {
  const place = places.get(scroller) ?? createReadingPlace(scroller);
  places.set(scroller, place);
  return place;
}

/** Share the anchor so a resize after loading older rows won't scroll twice. */
const places = new WeakMap<HTMLElement, ReadingPlace>();
type ReadingPlace = ReturnType<typeof createReadingPlace>;

function createReadingPlace(scroller: HTMLElement) {
  // Keep ancestors as fallbacks if syntax highlighting replaces the inner element.
  let held: { element: Element; top: number }[] = [];
  // Measure from the start of the chat so scrolling alone doesn't change the position.
  const topOf = (element: Element) =>
    element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const remember = (elements: Element[]) => {
    held = elements.map((element) => ({ element, top: topOf(element) }));
  };
  return {
    /** Keep browser anchoring off while the chat handles resizes. */
    correcting: false,
    hold(clicked?: Element) {
      remember(clicked ? [clicked] : elementsInMiddle(scroller));
    },
    /**
     * Restore the anchor. Return false if no saved element remains.
     * Pass the previous scroll position as `from` when the chat can shrink.
     * The browser may already have scrolled to the new end. Adjusting the
     * current position would scroll by the same distance again.
     */
    keep(from?: number): boolean {
      const left = held.filter(({ element }) => element.isConnected);
      const text = left[0];
      if (!text) return false;
      const moved = topOf(text.element) - text.top;
      if (Math.abs(moved) >= 1) scroller.scrollTop = (from ?? scroller.scrollTop) + moved;
      remember(left.map(({ element }) => element));
      return true;
    },
  };
}

/** Find elements at the midpoint, innermost first. Skip the chat column. */
function elementsInMiddle(scroller: HTMLElement): Element[] {
  // Measure halfway down the visible chat, which ends above the floating footer.
  const middle = scroller.getBoundingClientRect().top + roomAboveFooter(scroller) / 2;
  const found: Element[] = [];
  const column = footerSpace(scroller)?.previousElementSibling ?? scroller.lastElementChild;
  let inside: Element | undefined = column ?? undefined;
  while (inside) {
    const next = readRow(
      inside.children[firstBelow(inside.children, middle)] ?? inside.lastElementChild,
    );
    if (next) found.unshift(next);
    // If the midpoint falls in a gap, use the next element.
    inside = next && next.getBoundingClientRect().top <= middle ? next : undefined;
  }
  return found;
}

/** Choose a row that stays put as the reply or footer grows. */
function readRow(row: Element | null): Element | undefined {
  const isBelowReply = (each: Element | null) => each?.matches("[data-below-reply]") ?? false;
  // Holding a row below the reply would pull earlier lines up as new ones arrive.
  while (isBelowReply(row) && row?.previousElementSibling) row = row.previousElementSibling;
  // Hold the text below the footer so it stays put when Copy appears.
  const after = row?.matches("[data-reply-footer]") ? row.nextElementSibling : null;
  return (isBelowReply(after) ? row : (after ?? row)) ?? undefined;
}

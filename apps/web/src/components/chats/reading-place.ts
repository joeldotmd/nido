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
    /** Restore the anchor. Return false if no saved element remains. */
    keep(): boolean {
      const left = held.filter(({ element }) => element.isConnected);
      const text = left[0];
      if (!text) return false;
      const moved = topOf(text.element) - text.top;
      if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
      remember(left.map(({ element }) => element));
      return true;
    },
  };
}

/** Find elements at the midpoint, innermost first. Skip the chat column. */
function elementsInMiddle(scroller: HTMLElement): Element[] {
  const { top, height } = scroller.getBoundingClientRect();
  const middle = top + height / 2;
  const found: Element[] = [];
  let inside: Element | undefined = scroller.lastElementChild ?? undefined;
  while (inside) {
    let next: Element | undefined = inside.children[firstBelow(inside.children, middle)];
    // Copy can appear in a reply's footer and move the text below it, so hold that text.
    if (next?.matches("[data-reply-footer]")) next = next.nextElementSibling ?? next;
    if (next) found.unshift(next);
    // If the midpoint falls in a gap, use the next element.
    inside = next && next.getBoundingClientRect().top <= middle ? next : undefined;
  }
  return found;
}

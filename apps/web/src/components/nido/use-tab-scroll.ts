import { useEffect, useRef, type RefObject } from "react";
import { tabPart, useTabPart } from "./tab-places";

/**
 * `top` is in CSS pixels. Where blocks take their real height only near the screen
 * (`data-scroll-anchors` on their parent, as in a Page), `anchor` is the block at the page's top
 * and how far it was scrolled past its top.
 */
type ScrollPlace = { top: number; anchor: { index: number; offset: number } | null };

export const scrollPlaces = tabPart<ScrollPlace>();

/** How long a page is followed back to its place while it's still drawn and sized, in ms. */
const FOLLOW_MS = 1000;
/** The reader scrolling themselves stops the follow. */
const READER_SCROLLS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const anchorsIn = (element: HTMLElement) =>
  element.querySelector("[data-scroll-anchors]")?.children ?? null;

/** The first of `blocks` whose bottom is below `edge`; they run down the page in order. */
function firstBelow(blocks: HTMLCollection, edge: number): number {
  let low = 0;
  let high = blocks.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (blocks[middle]!.getBoundingClientRect().bottom > edge) {
      found = middle;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return found;
}

function placeOf(element: HTMLElement): ScrollPlace {
  const top = element.scrollTop;
  const blocks = anchorsIn(element);
  const edge = element.getBoundingClientRect().top;
  const index = blocks ? firstBelow(blocks, edge) : -1;
  if (!blocks || index === -1) return { top, anchor: null };
  return { top, anchor: { index, offset: edge - blocks[index]!.getBoundingClientRect().top } };
}

/** How much further down `element` must scroll to be at `place`. */
function distanceTo(element: HTMLElement, place: ScrollPlace): number {
  const block = place.anchor && anchorsIn(element)?.[place.anchor.index];
  if (!place.anchor || !block) return place.top - element.scrollTop;
  const edge = element.getBoundingClientRect().top;
  return block.getBoundingClientRect().top - edge + place.anchor.offset;
}

/**
 * Keeps the scroll place of the page in `scrollRef` for its tab, and scrolls back there when the
 * tab's page shows again, once it's no longer `busy`. For `FOLLOW_MS` after, the page follows its
 * place as its content takes its real size, until the reader scrolls.
 */
export function useTabScroll(
  scrollRef: RefObject<HTMLElement | null>,
  tabKey: string | null,
  busy: boolean,
) {
  const tabPlace = useTabPart(scrollPlaces, tabKey);
  // Scrolling back isn't the reader's, so it isn't kept.
  const following = useRef(false);
  // The place being scrolled back to, and until when; "done" once over, or with none to go to.
  const restore = useRef<{ place: ScrollPlace; until: number } | "done" | null>(null);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const keep = () => {
      if (!following.current) tabPlace.keep(placeOf(element));
    };
    element.addEventListener("scroll", keep, { passive: true });
    return () => element.removeEventListener("scroll", keep);
  }, [scrollRef, tabPlace]);

  useEffect(() => {
    const element = scrollRef.current;
    if (busy || !element || tabKey === null || restore.current === "done") return;
    if (restore.current === null) {
      const place = tabPlace.kept();
      if (!place) {
        restore.current = "done";
        return;
      }
      restore.current = { place, until: performance.now() + FOLLOW_MS };
    }
    const { place, until } = restore.current;
    following.current = true;
    let frame = 0;
    // A pause, such as the page loading again, picks up where it left off.
    const pause = () => {
      following.current = false;
      cancelAnimationFrame(frame);
      for (const type of READER_SCROLLS) element.removeEventListener(type, finish);
    };
    function finish() {
      restore.current = "done";
      pause();
    }
    const follow = () => {
      const distance = distanceTo(element, place);
      if (Math.abs(distance) >= 1) element.scrollTop += distance;
      if (performance.now() >= until) finish();
      else frame = requestAnimationFrame(follow);
    };
    for (const type of READER_SCROLLS) element.addEventListener(type, finish, { passive: true });
    follow();
    return pause;
  }, [busy, scrollRef, tabKey, tabPlace]);
}

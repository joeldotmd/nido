import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { tabPart, useTabPart } from "./tab-places";

/**
 * `top` is in CSS pixels. Where blocks take their real height only near the screen
 * (`data-scroll-anchors` on their parent, as in a Page), `anchor` is the block at the page's top
 * and how far it was scrolled past its top.
 */
type ScrollPlace = { top: number; anchor: { index: number; offset: number } | null };

export const scrollPlaces = tabPart<ScrollPlace>();
/** Follow the end as the content grows, since its final height isn't known yet. */
const END: ScrollPlace = { top: Infinity, anchor: null };

/** How long a page is followed back to its place while it's still drawn and sized, in ms. */
export const FOLLOW_MS = 1000;
/** The reader scrolling themselves stops the follow. */
const READER_SCROLLS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

const anchorsIn = (element: HTMLElement) =>
  element.querySelector("[data-scroll-anchors]")?.children ?? null;

/** The first of `blocks` whose bottom is below `edge`; they run down the page in order. */
export function firstBelow(blocks: HTMLCollection, edge: number): number {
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
  if (!place.anchor || !block) {
    const top = place === END ? element.scrollHeight - element.clientHeight : place.top;
    return top - element.scrollTop;
  }
  const edge = element.getBoundingClientRect().top;
  return block.getBoundingClientRect().top - edge + place.anchor.offset;
}

function scrollToPlace(element: HTMLElement, place: ScrollPlace) {
  const distance = distanceTo(element, place);
  if (Math.abs(distance) >= 1) element.scrollTop += distance;
}

/**
 * Restore the tab's scroll position once the page is no longer `busy`. With `startAtEnd`,
 * a tab with no saved position opens at the bottom. Follow either position as the content
 * takes its full size for up to `FOLLOW_MS` or until the reader scrolls.
 */
export function useTabScroll(
  scrollRef: RefObject<HTMLElement | null>,
  tabKey: string | null,
  busy: boolean,
  startAtEnd = false,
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

  // Rows can render after the animation callbacks for this frame have run.
  // Waiting for the next frame would briefly show the wrong part of the page.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!following.current || !element || !restore.current || restore.current === "done") return;
    scrollToPlace(element, restore.current.place);
  });

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (busy || !element || tabKey === null || restore.current === "done") return;
    if (restore.current === null) {
      const place = tabPlace.kept() ?? (startAtEnd ? END : null);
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
      scrollToPlace(element, place);
      if (performance.now() >= until) finish();
      else frame = requestAnimationFrame(follow);
    };
    for (const type of READER_SCROLLS) element.addEventListener(type, finish, { passive: true });
    follow();
    return pause;
  }, [busy, scrollRef, startAtEnd, tabKey, tabPlace]);
}

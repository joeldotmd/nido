import type { EditorView } from "@tiptap/pm/view";
import { addRoomAtEnd } from "./typed-menu-place";

/**
 * Brings a kept pair (`kept-pairs.ts`) into view clear of the toasts and the window's edges. The
 * toasts are measured once they've stopped moving and the pair again once the scroll has, because
 * blocks not laid out yet change height as they come into view. Where the Page can't scroll that
 * far, it gets room at its end or its start while pairs show.
 */

/** How far a pair stays from a toast or the window's edge, in pixels. */
export const TOAST_GAP = 16;

/** A box's top and bottom on the screen. */
export type Box = { top: number; bottom: number };

/** The edge of the window the toasts show at. */
export type Edge = "top" | "bottom";

/**
 * How far to scroll (`by`, down when positive) so `pair` shows in `area` clear of `toasts` at
 * `edge`, its top first when it doesn't fit. `roomBefore` and `roomAfter` are the room to add where
 * the Page can't scroll that far from `scroll.top` (of `scroll.max`).
 */
export function landClear(
  pair: Box,
  area: Box,
  toasts: Box[],
  edge: Edge,
  scroll: { top: number; max: number },
): { by: number; roomBefore: number; roomAfter: number } {
  let top = area.top + TOAST_GAP;
  let bottom = area.bottom - TOAST_GAP;
  if (toasts.length > 0 && edge === "bottom") {
    bottom = Math.min(bottom, ...toasts.map((toast) => toast.top - TOAST_GAP));
  }
  if (toasts.length > 0 && edge === "top") {
    top = Math.max(top, ...toasts.map((toast) => toast.bottom + TOAST_GAP));
  }
  let by = 0;
  const out = pair.top < top || pair.bottom > bottom;
  if (out && edge === "top") by = pair.top - top;
  else if (pair.bottom > bottom) by = Math.min(pair.bottom - bottom, pair.top - top);
  else if (pair.top < top) by = pair.top - top;
  if (by === 0) return { by, roomBefore: 0, roomAfter: 0 };
  const to = scroll.top + by;
  return {
    by,
    roomBefore: to < 0 ? -to : 0,
    roomAfter: to > scroll.max ? to - scroll.max : 0,
  };
}

/** `room` more than the padding `current`, which the Page's scroll height already counts. */
export const roomWith = (current: string, room: number) =>
  `${(Number.parseFloat(current) || 0) + room}px`;

/**
 * Calls `then` once `read` gives the same boxes two frames in a row, after `min` frames at least,
 * or after `max` frames whatever they are.
 */
export function whenStill(
  read: () => Box[],
  then: () => void,
  { min = 1, max = 60 }: { min?: number; max?: number } = {},
) {
  let last: string | null = null;
  let frames = 0;
  const step = () => {
    frames++;
    const now = JSON.stringify(read());
    if ((now === last && frames > min) || frames >= max) {
      then();
      return;
    }
    last = now;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * Whether `element` can scroll: it does now, or it's taller than its content, so room added at the
 * Page's end would let it. A wrapper that only grows with its content can't, such as one with only
 * `overflow-x: hidden`, whose `overflow-y` computes to auto.
 */
function canScroll(element: Element): boolean {
  if (element.scrollHeight > element.clientHeight) return true;
  return contentHeight(element) < element.clientHeight - 1;
}

/**
 * How tall `element`'s content is, padding included. The scroll height is never less than the
 * element's own height, so short content is measured to where its last child ends.
 */
function contentHeight(element: Element): number {
  if (element.scrollHeight > element.clientHeight) return element.scrollHeight;
  const top = element.getBoundingClientRect().top;
  let bottom = 0;
  for (const child of element.children) {
    bottom = Math.max(bottom, child.getBoundingClientRect().bottom - top);
  }
  return bottom + (Number.parseFloat(getComputedStyle(element).paddingBottom) || 0);
}

/**
 * The element the Page scrolls in: the nearest one set to scroll that can (`canScroll`), even while
 * everything fits. Where none can yet, as when the Page fills its area to the pixel, the outermost
 * one set to scroll, since a wrapper sits inside the scroll area.
 */
export function scrollerOf(element: HTMLElement): Element {
  let outermost: Element | null = null;
  for (let at = element.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY !== "auto" && overflowY !== "scroll") continue;
    if (canScroll(at)) return at;
    if (at !== document.body && at !== document.documentElement) outermost = at;
  }
  if (outermost) return outermost;
  return document.scrollingElement ?? document.documentElement;
}

/** The toasts on screen, not those on their way out. */
const toastBoxes = (): Box[] =>
  [...document.querySelectorAll("[data-slot=toast]:not([data-ending-style])")]
    .map((toast) => toast.getBoundingClientRect())
    .filter((box) => box.height > 0)
    .map(({ top, bottom }) => ({ top, bottom }));

/** The edge the toasts show at, from where their area sits in the window. */
function toastEdge(): Edge {
  const viewport = document.querySelector("[data-slot=toast-viewport]");
  if (!viewport) return "bottom";
  const box = viewport.getBoundingClientRect();
  return box.top < window.innerHeight - box.bottom ? "top" : "bottom";
}

/** How far a band and its tag reach past their block: the tag above, the band below. */
const ABOVE = 20;
const BELOW = 6;

/** How many times the pair is measured again after a scroll, at most. */
const TRIES = 8;

/** The landing under way: a newer one ends an older one. */
let landing = 0;

/** How long a landed pair is watched: this many checks, `WATCH_MS` apart, about 3 seconds. */
const WATCH = 20;
const WATCH_MS = 150;

/** Store the callbacks that remove each page's extra padding for pairs of conflicting edits. */
const pairRooms = new WeakMap<HTMLElement, (() => void)[]>();

/** Reserve space for the pair so resolving it leaves the toolbar's padding intact. */
function addPairRoom(page: HTMLElement, room: number) {
  pairRooms.set(page, [...(pairRooms.get(page) ?? []), addRoomAtEnd(page, room)]);
}

/** What landing a pair reads from the editor's view. */
export type PairView = Pick<EditorView, "dom" | "isDestroyed" | "nodeDOM">;

/**
 * Brings the pair's blocks, wherever `places` says they are now, into view clear of the toasts:
 * once the toasts stop moving, and again after each scroll until it's there. It jumps with reduced
 * motion and leaves the cursor where it is.
 */
export function bringPairIntoView(view: PairView, places: () => number[]) {
  const scroller = scrollerOf(view.dom);
  const mine = ++landing;
  /** The pair's blocks with their bands and tags, on the screen; null once they're gone. */
  const pairBox = (): Box | null => {
    const boxes = places().flatMap((at) => {
      const element = view.nodeDOM(at);
      return element instanceof HTMLElement ? [element.getBoundingClientRect()] : [];
    });
    if (boxes.length === 0) return null;
    return {
      top: Math.min(...boxes.map((box) => box.top)) - ABOVE,
      bottom: Math.max(...boxes.map((box) => box.bottom)) + BELOW,
    };
  };
  /** Where the pair and the Page are, to tell when they've stopped moving. */
  const where = (): Box[] => [
    pairBox() ?? { top: 0, bottom: 0 },
    { top: scroller.scrollTop, bottom: scroller.scrollHeight },
  ];
  // Lands the pair, and again once the scroll and the blocks laid out on the way have stopped
  // moving, until it lands where it already was. `retry` marks the one extra try after a scroll
  // that moved nothing.
  const land = (tries: number, was: string | null, retry = false) => {
    if (view.isDestroyed || tries === 0 || mine !== landing) return;
    const pair = pairBox();
    if (pair === null) return;
    const inWindow = scroller === document.scrollingElement;
    const area = inWindow
      ? { top: 0, bottom: window.innerHeight }
      : scroller.getBoundingClientRect();
    const { by, roomBefore, roomAfter } = landClear(pair, area, toastBoxes(), toastEdge(), {
      top: scroller.scrollTop,
      // Below 0 while the content ends short of the area, so the room asked for is all it needs.
      max: contentHeight(scroller) - scroller.clientHeight,
    });
    const { style } = view.dom;
    if (roomBefore > 0) style.paddingTop = roomWith(style.paddingTop, roomBefore);
    if (roomAfter > 0) addPairRoom(view.dom, roomAfter);
    const move = Math.round(by + roomBefore);
    const from = scroller.scrollTop;
    if (Math.abs(move) >= 1) {
      const less = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scroller.scrollBy({ top: move, behavior: less ? "instant" : "smooth" });
    } else if (was === JSON.stringify(pair)) {
      watch(pair, tries);
      return;
    }
    whenStill(
      where,
      () => {
        // A scroll that moved nothing won't move with more room either: none is added, but the pair
        // stays watched within the tries left, as a save's answer can still move it. With reduced
        // motion, though, the instant scroll may have run before room just added was laid out, so
        // it's tried once more. Only once: an area that grows with its content never scrolls.
        const stuck = Math.abs(move) >= 1 && scroller.scrollTop === from;
        const added = roomBefore > 0 || roomAfter > 0;
        if (stuck && (!added || retry)) {
          const landed = pairBox();
          if (landed !== null && !view.isDestroyed && mine === landing) watch(landed, tries - 1);
          return;
        }
        land(tries - 1, JSON.stringify(pairBox()), stuck);
      },
      { min: 8 },
    );
  };
  // A save's answer can draw blocks above a landed pair again at another height and move it while
  // the view stands still, so the pair is watched a while. Scrolling by hand ends the watch.
  const watch = (landed: Box, tries: number) => {
    const scrolled = scroller.scrollTop;
    let left = WATCH;
    const check = () => {
      if (view.isDestroyed || mine !== landing || scroller.scrollTop !== scrolled) return;
      const now = pairBox();
      if (now !== null && Math.abs(now.top - landed.top) > 2) {
        land(tries, null);
        return;
      }
      if (--left > 0) setTimeout(check, WATCH_MS);
    };
    setTimeout(check, WATCH_MS);
  };
  // A toast just added is drawn a few frames later, sliding in from the window's edge.
  whenStill(toastBoxes, () => land(TRIES, null), { min: 6 });
}

/** Takes away any room a pair needed, once no pair shows. */
export function clearRoom(view: Pick<EditorView, "dom">) {
  view.dom.style.paddingTop = "";
  for (const removeRoom of pairRooms.get(view.dom) ?? []) removeRoom();
  pairRooms.delete(view.dom);
}

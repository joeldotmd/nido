import { footerSpace, roomAboveFooter } from "../nido/use-floating-footer";

/** Matches the gap between rows, so nothing of the row above shows. */
const GAP = 24;
/** The least part of the view kept free for the reply below a tall message. */
const REPLY_SHARE = 0.4;
const GLIDE_MS = 250;

type Box = { top: number; bottom: number };

/**
 * The two chat settings about scrolling. `toTop` moves a sent message near the top, with free space
 * below it. `follows` keeps a chat at its end as the reply grows, or once the reply has used up
 * the free space.
 */
export type Scrolling = { toTop: boolean; follows: boolean };

const nearTop = ({ top, bottom }: Box, room: number) =>
  // Show the end of a tall message, so its reply is in view too.
  Math.max(top - GAP, bottom - room * (1 - REPLY_SHARE));
const aboveBox = ({ bottom }: Box, room: number) => bottom + GAP - room;

/** Where `element` is from the start of the chat, so scrolling doesn't change it. */
export function boxInChat(scroller: HTMLElement, element: Element): Box {
  const { top, bottom } = element.getBoundingClientRect();
  const start = scroller.getBoundingClientRect().top - scroller.scrollTop;
  return { top: top - start, bottom: bottom - start };
}

export function restingPlace(
  scroller: HTMLElement,
  element: Element,
  { toTop }: Scrolling,
): number {
  // The find bar covers the top of the chat and sets this padding.
  const covered = parseFloat(scroller.style.scrollPaddingTop) || 0;
  const { top, bottom } = boxInChat(scroller, element);
  const box = { top: top - covered, bottom };
  const place = (toTop ? nearTop : aboveBox)(box, roomAboveFooter(scroller));
  return Math.max(0, Math.round(place));
}

/**
 * Free space at the end of the chat, so a message can sit near the top before its reply fills the
 * view. It's a margin on the footer's space, so neither the rows nor `roomAboveFooter` change.
 */
export function createFreeSpace(scroller: HTMLElement) {
  let size = 0;
  const set = (next: number) => {
    const space = footerSpace(scroller);
    if (!space || next === size) return;
    size = next;
    // Reduced motion would delay the new size by one frame.
    space.style.transitionProperty = "none";
    space.style.marginTop = next === 0 ? "" : `${next}px`;
  };
  return {
    size: () => size,
    /** Where the rows end. The free space and the footer come after it. */
    rowsEnd() {
      const space = footerSpace(scroller);
      return space ? boxInChat(scroller, space).top - size : 0;
    },
    /** Leaves just enough space for the chat to scroll down to `top`. */
    reach(top: number) {
      const space = footerSpace(scroller);
      if (!space) return;
      const end = boxInChat(scroller, space).bottom - size;
      set(Math.max(0, Math.ceil(top + scroller.clientHeight - end)));
    },
    clear: () => set(0),
  };
}

/** Scrolls to a place that can still move on the way, as rows above it change height. */
export function createGlide(scroller: HTMLElement) {
  let frame: number | null = null;
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  return {
    running: () => frame !== null,
    cancel,
    start(to: () => number, { atOnce = false, done }: { atOnce?: boolean; done: () => void }) {
      cancel();
      const from = scroller.scrollTop;
      const far = to() - from;
      // Frames don't run in a hidden window.
      const still = document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (atOnce || still || Math.abs(far) < 1) {
        scroller.scrollTop = to();
        done();
        return;
      }
      // From far up in a long chat, only the last stretch moves.
      const stretch = Math.sign(far) * Math.min(Math.abs(far), roomAboveFooter(scroller));
      const startedAt = performance.now();
      const step = () => {
        const left = 1 - Math.min(1, (performance.now() - startedAt) / GLIDE_MS);
        scroller.scrollTop = to() - stretch * left ** 3;
        if (left > 0) {
          frame = requestAnimationFrame(step);
          return;
        }
        frame = null;
        done();
      };
      step();
    },
  };
}

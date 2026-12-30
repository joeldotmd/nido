import { useEffect, useMemo, useRef } from "react";

/** Scroll speed in pixels per second at the inner and outer edges of the scroll area. */
const SLOWEST = 80;
const FASTEST = 900;
/** Cap the elapsed time per frame so a delayed frame won’t make the list jump. */
const LONGEST_FRAME_MS = 50;

/**
 * Returns the scroll speed in pixels per second at `y`. Negative values scroll up. Speed increases
 * toward the edge and stays at zero outside the list and in the center.
 */
export function edgeSpeed(y: number, top: number, bottom: number, edge: number): number {
  if (y < top || y > bottom) return 0;
  const speed = (distance: number) => SLOWEST + (FASTEST - SLOWEST) * (1 - distance / edge);
  if (y - top < edge && y - top <= bottom - y) return -speed(y - top);
  if (bottom - y < edge) return speed(bottom - y);
  return 0;
}

/**
 * Call `at` as the pointer moves. The list scrolls within one row of either edge. After each step,
 * `onScrolled` checks which row is now under the pointer.
 */
export function useEdgeScroll(onScrolled: () => void) {
  const scrolled = useRef(onScrolled);
  scrolled.current = onScrolled;
  const scroll = useMemo(() => {
    let place: { list: HTMLElement; y: number; edge: number } | null = null;
    let frame = 0;
    let last = 0;
    const speed = () => {
      if (!place) return 0;
      const { top, bottom } = place.list.getBoundingClientRect();
      return edgeSpeed(place.y, top, bottom, place.edge);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      place = null;
    };
    const step = (now: number) => {
      frame = 0;
      const pace = speed();
      if (!place || pace === 0) return;
      const { list } = place;
      const before = list.scrollTop;
      // The first frame can predate the drag. Clamp elapsed time to zero so scrolling can’t
      // reverse.
      const passed = Math.min(Math.max(0, now - last), LONGEST_FRAME_MS);
      // Scroll at least one pixel so rounding `scrollTop` won’t stop the next frame.
      const by = Math.max(1, (Math.abs(pace) * passed) / 1000);
      list.scrollTop = before + Math.sign(pace) * by;
      last = now;
      if (list.scrollTop === before) return;
      frame = requestAnimationFrame(step);
      scrolled.current();
    };
    const at = (list: HTMLElement, y: number, edge: number) => {
      place = { list, y, edge };
      if (frame !== 0 || speed() === 0) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    return { at, stop };
  }, []);
  useEffect(() => scroll.stop, [scroll]);
  return scroll;
}

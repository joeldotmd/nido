import { useLayoutEffect, type RefObject } from "react";

/**
 * Measure the footer height, the gap between the bottom edges of the message box
 * and footer, and the scrollbar width. Set CSS variables on the area so the fade
 * and space at the end adjust without a React render.
 */
export function useFloatingFooter(
  scrollRef: RefObject<HTMLElement | null>,
  footerRef: RefObject<HTMLElement | null>,
  { enabled, shown }: { enabled: boolean; shown: boolean },
) {
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const footer = footerRef.current;
    const area = scroller?.parentElement;
    if (!enabled || !scroller || !footer || !area) return;
    const measure = () => {
      // A hidden tab has zero height. Keep the last measurements.
      if (scroller.clientHeight === 0) return;
      const { bottom, height } = footer.getBoundingClientRect();
      const box = footer.querySelector("[data-message-box]")?.getBoundingClientRect();
      const scrollbar = scroller.offsetWidth - scroller.clientWidth;
      area.style.setProperty("--footer-height", `${height}px`);
      area.style.setProperty("--footer-below", `${box?.height ? bottom - box.bottom : 0}px`);
      area.style.setProperty("--scrollbar-size", `${scrollbar}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    observer.observe(scroller);
    return () => observer.disconnect();
    // Depend on `shown` to measure the space in the frame when the box first appears,
    // before the chat restores its scroll position.
  }, [enabled, footerRef, scrollRef, shown]);
}

/** The empty space at the end of the content, as tall as the footer. */
export const footerSpace = (scroller: HTMLElement) =>
  scroller.querySelector<HTMLElement>(":scope > [data-footer-space]");

/** The visible height above the footer. */
export const roomAboveFooter = (scroller: HTMLElement) =>
  Math.max(0, scroller.clientHeight - (footerSpace(scroller)?.offsetHeight ?? 0));

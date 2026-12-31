import { useEffect, type RefObject } from "react";
import { footerSpace, roomAboveFooter } from "../nido/use-floating-footer";

/**
 * Keep the same line at the bottom when the phone keyboard opens or the message box appears.
 * On return, keep `ready` false until the box appears. Otherwise a late box shifts
 * the restored position down by its height.
 */
export function useBottomStaysPut(scrollRef: RefObject<HTMLDivElement | null>, ready = true) {
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!ready || !scroller) return;
    let height = roomAboveFooter(scroller);
    // Tracked on scroll, because by the time the observer runs the browser may already have moved
    // it, such as down to its new end.
    let top = scroller.scrollTop;
    const onScroll = () => {
      top = scroller.scrollTop;
    };
    const observer = new ResizeObserver(() => {
      const before = height;
      height = roomAboveFooter(scroller);
      // Hiding a tab collapses it to zero. The first observation can also report
      // the same height after the tab has restored its scroll position.
      if (before === 0 || height === 0 || before === height) return;
      // The chat may have scrolled down since the last scroll event.
      // Keep the earlier position if the browser clamped it to a lower maximum.
      scroller.scrollTop = Math.max(top, scroller.scrollTop) + before - height;
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(scroller);
    const space = footerSpace(scroller);
    if (space) observer.observe(space);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [ready, scrollRef]);
}

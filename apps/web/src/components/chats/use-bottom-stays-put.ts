import { useEffect, type RefObject } from "react";

/**
 * Keep the last message in view when the phone keyboard opens or the message box appears.
 * A chat opens at its end, so the box can cover the last message as the chat loads.
 */
export function useBottomStaysPut(scrollRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let height = scroller.clientHeight;
    // Tracked on scroll, because by the time the observer runs the browser may already have moved
    // it, such as down to its new end.
    let top = scroller.scrollTop;
    const onScroll = () => {
      top = scroller.scrollTop;
    };
    const observer = new ResizeObserver(() => {
      const before = height;
      height = scroller.clientHeight;
      // A hidden tab is 0 high and comes back where it was. An unchanged height leaves the place
      // alone, so a tab's kept place that was just put back stays.
      if (before === 0 || height === 0 || before === height) return;
      scroller.scrollTop = top + before - height;
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [scrollRef]);
}

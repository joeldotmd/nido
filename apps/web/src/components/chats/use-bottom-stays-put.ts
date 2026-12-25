import { useEffect, type RefObject } from "react";

/**
 * Keeps the bottom of the conversation in place when it gets shorter or taller, as when the phone
 * keyboard opens under the box, so the last message doesn't go behind the box. It starts only once
 * `boxShows`: the box showing up as the chat loads makes the conversation shorter too, and a chat
 * must still open at its top.
 */
export function useBottomStaysPut(scrollRef: RefObject<HTMLDivElement | null>, boxShows: boolean) {
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !boxShows) return;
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
  }, [scrollRef, boxShows]);
}

import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * `scrollRef` is the page's scrolling element; the returned `listRef` goes on the list, which may
 * start further down. Rows have one height, so nothing moves as they're drawn.
 */
export function usePageVirtualizer<List extends HTMLElement>({
  count,
  rowHeight,
  scrollRef,
}: {
  count: number;
  rowHeight: number;
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const listRef = useRef<List>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  // The page's ref is set only after this list's layout effects, so it's read here. The list's
  // offset is measured again when the page or one of its direct children changes size, such as a
  // notice above the list. A direct child added after the list mounts isn't observed.
  useEffect(() => {
    const list = listRef.current;
    const element = scrollRef.current;
    setScroller(element);
    if (!list || !element) return;
    const measure = () =>
      setScrollMargin(
        list.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop,
      );
    measure();
    // Without ResizeObserver the first measurement stands.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [scrollRef]);

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scroller,
    estimateSize: () => rowHeight,
    overscan: 8,
    scrollMargin,
  });
  // TanStack Virtual doesn't measure again when only `estimateSize` changes, so a new row height,
  // from another template or Size, is passed on here.
  useEffect(() => virtualizer.measure(), [virtualizer, rowHeight]);
  const rows = virtualizer.getVirtualItems();
  // The space above and below the drawn rows, which keeps the scroll bar true to the whole list.
  const paddingTop = (rows[0]?.start ?? scrollMargin) - scrollMargin;
  const paddingBottom =
    virtualizer.getTotalSize() - (rows.at(-1)?.end ?? scrollMargin) + scrollMargin;
  return { listRef, rows, paddingTop, paddingBottom };
}

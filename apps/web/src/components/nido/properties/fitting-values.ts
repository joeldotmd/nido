import { useLayoutEffect, useState, type RefObject } from "react";

/** The widest the count of values that don't fit gets, such as "+12". */
const COUNT_WIDTH = 44;

/** How many of these widths fit a row, from the first, leaving room for a count of the others. */
export function fittingValues(widths: readonly number[], room: number, gap: number): number {
  const needed = (count: number) =>
    widths.slice(0, count).reduce((sum, width) => sum + width + gap, 0);
  if (needed(widths.length) - gap <= room) return widths.length;
  let count = widths.length - 1;
  while (count > 1 && needed(count) + COUNT_WIDTH > room) count -= 1;
  // The first shows even when it has to be cut short.
  return count;
}

/**
 * How many of the values in `row` fit beside what else is on its line, measured again whenever
 * either changes size. Those that don't fit keep their width, out of sight.
 */
export function useFittingValues(row: RefObject<HTMLElement | null>, names: string): number {
  const [count, setCount] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const values = row.current;
    const line = values?.parentElement;
    if (!values || !line) return;
    const items = [...values.querySelectorAll<HTMLElement>("[data-property]")];
    const measure = () => {
      // Not laid out, as in a hidden tab.
      if (line.clientWidth === 0) return;
      const gap = Number.parseFloat(getComputedStyle(line).columnGap) || 0;
      const others = [...line.children].filter(
        (child): child is HTMLElement => child instanceof HTMLElement && child !== values,
      );
      const room = others.reduce((left, child) => left - child.offsetWidth - gap, line.clientWidth);
      setCount(
        fittingValues(
          items.map((item) => item.offsetWidth),
          room,
          gap,
        ),
      );
    };
    measure();
    // Without ResizeObserver the first measurement stands.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const element of [line, ...items]) observer.observe(element);
    return () => observer.disconnect();
  }, [row, names]);
  return count;
}

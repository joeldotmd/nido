import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * Whether a page's bar wraps onto two lines: its crumbs on the first, its buttons on the second.
 * It does once the bar's `room` can't hold the `buttons` and what the `crumbs` need beside them,
 * with the `gap` between. Crumbs that need nothing, or a bar without buttons, never wrap.
 */
export function barWraps({
  room,
  buttons,
  gap,
  crumbs,
}: {
  room: number;
  buttons: number;
  gap: number;
  crumbs: number;
}): boolean {
  return crumbs > 0 && buttons > 0 && room < buttons + gap + crumbs;
}

/**
 * Whether the bar `row` wraps (`barWraps`), measured again whenever it or its `buttons` change
 * size. `crumbs` is what its crumbs need (`Breadcrumbs`' `onNeedChange`). Every width measured is
 * the same wrapped or not, so wrapping never undoes itself.
 */
export function useBarWraps(
  row: RefObject<HTMLElement | null>,
  buttons: RefObject<HTMLElement | null>,
  crumbs: number,
): boolean {
  const [wraps, setWraps] = useState(false);
  useLayoutEffect(() => {
    const bar = row.current;
    const group = buttons.current;
    if (!bar || !group) {
      setWraps(false);
      return;
    }
    const measure = () => {
      const style = getComputedStyle(bar);
      const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
      setWraps(
        barWraps({
          room: bar.clientWidth - (padding || 0),
          buttons: group.getBoundingClientRect().width,
          gap: Number.parseFloat(style.columnGap) || 0,
          crumbs,
        }),
      );
    };
    measure();
    // Without ResizeObserver the first measurement stands.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(group);
    return () => observer.disconnect();
  }, [row, buttons, crumbs]);
  return wraps;
}

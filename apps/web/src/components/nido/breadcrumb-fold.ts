/**
 * How many crumbs, counted from the Nest's, fold into "…" so the rest fit in `room`; 0 when the
 * whole path fits. Each of `widths` includes the "/" before it, and `gap` is counted apart. The
 * page never folds: when it still doesn't fit, its name is cut instead.
 */
export function foldedCrumbs(widths: number[], fold: number, gap: number, room: number): number {
  const count = widths.length;
  if (count < 2) return 0;
  const whole = widths.reduce((sum, width) => sum + width, 0) + gap * (count - 1);
  // Half a pixel of slack: widths are fractional and rounding mustn't fold a path that fits.
  if (whole <= room + 0.5) return 0;
  let used = fold + gap + widths[count - 1]!;
  let first = count - 1;
  // The nearest folders stay, as many as fit. The Nest's crumb is never kept beside "…".
  while (first > 1 && used + gap + widths[first - 1]! <= room + 0.5) {
    first -= 1;
    used += gap + widths[first]!;
  }
  return first;
}

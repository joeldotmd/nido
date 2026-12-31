/**
 * Briefly highlight an item after an upload or drop. Keep the open item’s usual background unless
 * `tintOpenItem` is set.
 */
export function landedClass(active: boolean, tintOpenItem: boolean): string | undefined {
  if (!active) return "nido-just-uploaded";
  return tintOpenItem ? "nido-just-uploaded nido-just-moved-open" : undefined;
}

/**
 * Briefly highlight an item after an upload or drop. Keep the open item’s usual background unless
 * `tintOpenItem` is set.
 */
export function landedClass(active: boolean, tintOpenItem: boolean): string | undefined {
  return !active || tintOpenItem ? "nido-just-uploaded" : undefined;
}

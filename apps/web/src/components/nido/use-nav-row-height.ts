import { useCssPixels } from "./use-css-pixels";

/** The 36px fallback matches Luma at Normal size. */
export function useNavRowHeight(): number {
  return useCssPixels("var(--nav-row-height)", 36);
}

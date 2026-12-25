import { createContext, useContext, useEffect, useState } from "react";

/**
 * `shown`: the placeholders are visible; until then they keep their space, hidden. `holding`: a
 * part that's ready still shows its placeholder, so every part swaps at once. Call what
 * `addLoading` returns when the part is done.
 */
export type PageLoading = {
  shown: boolean;
  holding: boolean;
  addLoading(): () => void;
};

/** Outside an item page, such as in a story of one part, placeholders show at once. */
export const PageLoadingContext = createContext<PageLoading>({
  shown: true,
  holding: false,
  addLoading: () => () => undefined,
});

export const usePageLoading = () => useContext(PageLoadingContext);

/**
 * Whether a part still draws its placeholder: while it loads, and through the hold if it was still
 * loading when the placeholders showed. A part ready before then keeps its content.
 */
export function useHeldPlaceholder(
  loading: boolean,
  { shown, holding }: Pick<PageLoading, "shown" | "holding">,
): boolean {
  // Whether this part was loading when the placeholders showed; null while they don't show.
  const [loadingWhenShown, setLoadingWhenShown] = useState<boolean | null>(null);
  if (shown && loadingWhenShown === null) setLoadingWhenShown(loading);
  if (!shown && loadingWhenShown !== null) setLoadingWhenShown(null);
  return loading || (holding && loadingWhenShown === true);
}

/**
 * Whether a part draws its placeholders. While it does, the page counts it as loading, for its
 * status and its placeholders' timing.
 */
export function usePlaceholders(loading: boolean): boolean {
  const page = usePageLoading();
  const placeholders = useHeldPlaceholder(loading, page);
  const { addLoading } = page;
  useEffect(() => (placeholders ? addLoading() : undefined), [addLoading, placeholders]);
  return placeholders;
}

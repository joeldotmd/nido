import type { ItemSummary } from "@nido/core/content-contract";
import { isAtOrInside } from "@/lib/nest-path";

/** Leave out items inside another selected folder: they go wherever the folder goes. */
export const outermost = (items: readonly ItemSummary[]) =>
  items.filter(
    ({ path }) => !items.some((other) => other.path !== path && isAtOrInside(path, other.path)),
  );

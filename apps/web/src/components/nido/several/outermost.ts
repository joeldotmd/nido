import type { ItemSummary } from "@nido/core/content-contract";
import { isAtOrInside } from "@/lib/nest-path";

/** Skip items inside a selected folder because the action already includes its contents. */
export const outermost = (items: readonly ItemSummary[]) =>
  items.filter(
    ({ path }) => !items.some((other) => other.path !== path && isAtOrInside(path, other.path)),
  );

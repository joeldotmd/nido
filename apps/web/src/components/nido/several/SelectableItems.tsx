import type { ItemSummary } from "@nido/core/content-contract";
import type { ReactNode } from "react";
import { ItemSelectionContext, stopTextSelection, useItemSelection } from "./item-selection";
import { SelectionLine } from "./SelectionLine";

const NONE: readonly ItemSummary[] = [];

/**
 * Lets several of `items` be selected in the grid or table under it. The count is for screen readers
 * only, so selecting an item doesn’t shift the page.
 */
export function SelectableItems({
  items,
  children,
}: {
  /** The items in order, or null while they load or can’t be changed. */
  items: readonly ItemSummary[] | null;
  children: ReactNode;
}) {
  const selection = useItemSelection(items ?? NONE);
  return (
    <ItemSelectionContext value={items ? selection : null}>
      <SelectionLine selection={selection} hidden />
      <div onMouseDown={stopTextSelection}>{children}</div>
    </ItemSelectionContext>
  );
}

import type { ItemSummary } from "@nido/core/content-contract";
import type { ReactNode } from "react";
import {
  ItemSelectionContext,
  stopTextSelection,
  useItemSelection,
  type ItemSelection,
} from "./item-selection";
import { SelectionLine } from "./SelectionLine";

/** Allow selection in a grid or table that shows `items` in order. */
export function SelectableItems({
  items,
  children,
}: {
  items: readonly ItemSummary[];
  children: ReactNode;
}) {
  return <SelectionArea selection={useItemSelection(items)}>{children}</SelectionArea>;
}

/**
 * Provide the selection to a grid or table. Announce the count to screen readers without shifting
 * the page. Pass `null` while the items load or can’t be changed.
 */
export function SelectionArea({
  selection,
  children,
}: {
  selection: ItemSelection | null;
  children: ReactNode;
}) {
  return (
    <ItemSelectionContext value={selection}>
      <SelectionLine selection={selection} hidden />
      <div onMouseDown={stopTextSelection}>{children}</div>
    </ItemSelectionContext>
  );
}

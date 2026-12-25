import { SORT_ORDER_CHOICES, sortDirectionChoices } from "@nido/core/setting-choices";
import type { NidoSettings } from "@nido/core/settings-contract";

/** A sort order: the Explorer's (`explorer.sortOrder`) or the Pages list's, which has no Folders. */
export type SortOrderValue = NidoSettings["explorer.sortOrder"] | NidoSettings["pages.sortOrder"];
export type SortOrderField = keyof NidoSettings["explorer.sortOrder"];

/**
 * `order` with one field set to `value`, or null when `value` isn't one of that field's choices.
 * One case per field: each has its own literal type, so a generic would need type assertions.
 */
export function withSortOrderField<Order extends SortOrderValue>(
  order: Order,
  field: SortOrderField,
  value: string,
): Order | null {
  switch (field) {
    case "by": {
      const choice = SORT_ORDER_CHOICES.by.find((candidate) => candidate.value === value);
      return choice ? { ...order, by: choice.value } : null;
    }
    case "direction": {
      const choice = sortDirectionChoices(order.by).find((candidate) => candidate.value === value);
      return choice ? { ...order, direction: choice.value } : null;
    }
    case "folders": {
      const choice = SORT_ORDER_CHOICES.folders.find((candidate) => candidate.value === value);
      return choice && "folders" in order ? { ...order, folders: choice.value } : null;
    }
  }
}

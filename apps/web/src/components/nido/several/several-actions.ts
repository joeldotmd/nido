import type { ItemSummary } from "@nido/core/content-contract";
import { createContext, useContext } from "react";

/**
 * Act on each selected folder and its contents together. If only one item remains after excluding
 * descendants, use that item’s usual action.
 */
export type SeveralActions = {
  /** Ask for a folder, then move the items there. */
  move(items: readonly ItemSummary[], returnFocus: HTMLElement | null): void;
  moveToTrash(items: readonly ItemSummary[]): void;
  /** Ask first, then delete the items for good. */
  deleteItems(items: readonly ItemSummary[], returnFocus: HTMLElement | null): void;
};

export const SeveralActionsContext = createContext<SeveralActions | null>(null);

/** Return `null` to turn off selection where items can’t be changed, including the demo. */
export const useSeveralActions = () => useContext(SeveralActionsContext);

import type { ItemSummary } from "@nido/core/content-contract";
import { createContext, useContext } from "react";

/**
 * Actions on several selected items. An item inside another selected folder goes along with it, and
 * if that leaves one item, the action is the same as from that item’s own menu.
 */
export type SeveralActions = {
  /** Ask for a folder, then move the items there. */
  move(items: readonly ItemSummary[], returnFocus: HTMLElement | null): void;
  moveToTrash(items: readonly ItemSummary[]): void;
  /** Ask first, then delete the items for good. */
  deleteItems(items: readonly ItemSummary[], returnFocus: HTMLElement | null): void;
};

export const SeveralActionsContext = createContext<SeveralActions | null>(null);

/** Null where items can’t be changed, such as in the demo: lists there have no selection. */
export const useSeveralActions = () => useContext(SeveralActionsContext);

import type { ItemSummary } from "@nido/core/content-contract";
import { createContext, useContext, useEffect, useLayoutEffect, useRef } from "react";
import type { DropSpot } from "./drop-spot";

/** Sidebar lists that can start or receive a drag. */
export type DragList = "explorer" | "pages";

/** The current rows and scroll area of a registered list. */
export type ListRows = {
  /** Returns the drop destination for this element, or `null` if there’s none. */
  spotAt(element: Element): DropSpot | null;
  /** Returns the item under the pointer, or `null` outside an item row. */
  itemAt(element: Element): ItemSummary | null;
  /** Height in pixels of the scroll area at each edge. */
  rowHeight: number;
};

export type ItemDrags = {
  /** The item and its source list when the drag started. */
  dragged: { item: ItemSummary; list: DragList } | null;
  /** The folder to highlight and the list under the pointer. */
  target: { folder: ItemSummary; list: DragList } | null;
  /** Registers a list for dragging and dropping. Call the returned function to unregister it. */
  addList(list: DragList, element: HTMLElement, rows: () => ListRows): () => void;
};

export const ItemDragsContext = createContext<ItemDrags | null>(null);

/**
 * Registers the list and returns the paths to fade and highlight in this list. Both are `null` when
 * dragging is unavailable, including in the demo.
 */
export function useListDrags(list: DragList, element: HTMLElement | null, rows: ListRows) {
  const drags = useContext(ItemDragsContext);
  const latest = useRef(rows);
  useLayoutEffect(() => {
    latest.current = rows;
  });
  const addList = drags?.addList;
  useEffect(() => {
    if (addList && element) return addList(list, element, () => latest.current);
  }, [addList, list, element]);
  return {
    dragged: drags?.dragged?.list === list ? drags.dragged.item.path : null,
    target: drags?.target?.list === list ? drags.target.folder.path : null,
  };
}

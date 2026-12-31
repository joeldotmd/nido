import type { ItemSummary } from "@nido/core/content-contract";
import type { TrashShow } from "@nido/core/trash-shows";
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

/** Identify the folder or Trash row to highlight, including which list it belongs to. */
export type DropTarget = { folder: ItemSummary; list: DragList } | { trash: TrashShow };

export type ItemDrags = {
  /** The item and its source list when the drag started. */
  dragged: { item: ItemSummary; list: DragList } | null;
  target: DropTarget | null;
  /** Registers a list for dragging and dropping. Call the returned function to unregister it. */
  addList(list: DragList, element: HTMLElement, rows: () => ListRows): () => void;
  /**
   * Register the list’s Trash row. Calling the returned function unregisters the row and cancels
   * any active drag.
   */
  addTrash(show: TrashShow, element: HTMLElement): () => void;
};

export const ItemDragsContext = createContext<ItemDrags | null>(null);

/**
 * Whether an item is being dragged. Separate from `ItemDragsContext`, which also changes with the
 * drop target, so the menu of every row doesn’t render again as the pointer moves.
 */
export const DraggingContext = createContext(false);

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
  const target = drags?.target;
  return {
    dragged: drags?.dragged?.list === list ? drags.dragged.item.path : null,
    target: target && "folder" in target && target.list === list ? target.folder.path : null,
  };
}

/** Registers a Trash row as a drop target and returns whether to highlight it. */
export function useTrashDrop(show: TrashShow, element: HTMLElement | null): boolean {
  const drags = useContext(ItemDragsContext);
  const addTrash = drags?.addTrash;
  useEffect(() => {
    if (addTrash && element) return addTrash(show, element);
  }, [addTrash, show, element]);
  const target = drags?.target;
  return target ? "trash" in target && target.trash === show : false;
}

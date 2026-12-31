import type { ItemSummary } from "@nido/core/content-contract";
import type { TrashShow } from "@nido/core/trash-shows";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from "react";
import type { ItemSelection } from "../several/item-selection";
import type { DropSpot } from "./drop-spot";

/** Sidebar lists where a drag can start or end. */
export type SidebarList = "explorer" | "pages" | "projects";

/** Lists where a drag can start or end. Each panel can show a different folder in Contents. */
export type DragList = SidebarList | "contents";

/** The current rows and scroll area of a registered list. */
export type ListRows = {
  /** Returns the drop destination for this element, or `null` if there’s none. */
  spotAt(element: Element): DropSpot | null;
  /** Returns the item under the pointer, or `null` outside an item row. */
  itemAt(element: Element): ItemSummary | null;
  /** Use this list’s selection only if it includes the item being dragged. */
  selection: ItemSelection | null;
  /** Height in pixels of the scroll area at each edge. */
  rowHeight: number;
  /** The element that scrolls when the list itself doesn’t, such as the page in Contents. */
  scrollRef?: RefObject<HTMLElement | null>;
};

/**
 * Highlight the destination folder in its own list or the Trash row. Only folder targets have a
 * `copy` flag.
 */
export type DropTarget =
  | { folder: ItemSummary; list: DragList; element: HTMLElement; copy: boolean }
  | { trash: TrashShow };

export type ItemDrags = {
  /** The items and their source list when the drag started. */
  dragged: { items: readonly ItemSummary[]; list: DragList; element: HTMLElement } | null;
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
 * Keep the drag state separate from the drop target so every row menu doesn’t rerender as the
 * pointer moves between folders.
 */
export const DraggingContext = createContext(false);

/**
 * Register the list for drag and drop. Use `dragged` to fade the source rows and `target` to
 * highlight the destination folder. Only the source list gets the dragged paths. Only the
 * destination list gets the folder. Without a drag, `dragged` is empty, `target` is `null`, and
 * `copy` is `false`.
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
  const dragged = drags?.dragged;
  const target = drags?.target && "folder" in drags.target ? drags.target : null;
  const here = target?.element === element ? target : null;
  return {
    dragged: dragged?.element === element ? dragged.items.map(({ path }) => path) : NO_PATHS,
    target: here?.folder ?? null,
    copy: here?.copy ?? false,
  };
}

const NO_PATHS: readonly string[] = [];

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

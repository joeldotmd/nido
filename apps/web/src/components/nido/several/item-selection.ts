import type { ItemSummary } from "@nido/core/content-contract";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import type { ItemActions } from "../item-actions";
import { itemsText } from "./several-sentences";
import { useSeveralActions } from "./several-actions";

/** The items selected in one list. Each list on screen has a selection of its own. */
export type ItemSelection = {
  /** The selected items, in the list’s order. */
  items: readonly ItemSummary[];
  has(path: string): boolean;
  /**
   * Handle a click on an item. Return whether it changed the selection, so the item shouldn’t open.
   * A plain click clears the selection and returns `false`, unless it’s a tap while something is
   * selected.
   */
  press(item: ItemSummary, event: Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey">): boolean;
  toggle(item: ItemSummary): void;
  clear(): void;
};

/** Null outside a list that supports selection, such as in search results or the demo. */
export const ItemSelectionContext = createContext<ItemSelection | null>(null);

export const useSelection = () => useContext(ItemSelectionContext);

const NONE: ReadonlySet<string> = new Set();

/**
 * The selection of a list that shows `listed`, in order. Items that leave the list, such as when
 * they move or their folder closes, leave the selection too, so an action never includes an item
 * the user can’t see. Null where several items can’t be changed.
 */
export function useItemSelection(listed: readonly ItemSummary[]): ItemSelection | null {
  const enabled = useSeveralActions() !== null;
  const [paths, setPaths] = useState(NONE);
  // The last item clicked, where a Shift+click starts its range.
  const anchor = useRef<string | null>(null);
  const items = paths.size === 0 ? [] : listed.filter((item) => paths.has(item.path));
  if (items.length !== paths.size) setPaths(new Set(items.map((item) => item.path)));

  const isSelecting = items.length > 0;
  const byTouch = useTouched(isSelecting);
  if (!enabled) return null;

  const toggle = ({ path }: ItemSummary) => {
    anchor.current = path;
    const next = new Set(paths);
    if (!next.delete(path)) next.add(path);
    setPaths(next);
  };
  const selectTo = ({ path }: ItemSummary, added: boolean) => {
    const from = listed.findIndex((item) => item.path === anchor.current);
    const to = listed.findIndex((item) => item.path === path);
    if (from < 0) anchor.current = path;
    const range = listed.slice(from < 0 ? to : Math.min(from, to), Math.max(from, to) + 1);
    setPaths(new Set([...(added ? paths : NONE), ...range.map((item) => item.path)]));
  };
  return {
    items,
    has: (path) => paths.has(path),
    press: (item, { ctrlKey, metaKey, shiftKey }) => {
      const primary = ctrlKey || metaKey;
      if (shiftKey) selectTo(item, primary);
      else if (primary || (isSelecting && byTouch.current)) toggle(item);
      else {
        anchor.current = item.path;
        if (isSelecting) setPaths(NONE);
        return false;
      }
      return true;
    },
    toggle,
    clear: () => setPaths(NONE),
  };
}

/** A list’s `onMouseDown`: Shift+click selects items, not the text between them. */
export function stopTextSelection(event: MouseEvent) {
  if (event.shiftKey && event.button === 0) event.preventDefault();
}

/**
 * Whether the last press was a tap, while `active`. A click on a row’s padding reaches its button
 * as a copy without a pointer type, so read it from the press itself.
 */
function useTouched(active: boolean): RefObject<boolean> {
  const touched = useRef(false);
  useEffect(() => {
    if (!active) return;
    const onPointerDown = (event: PointerEvent) => {
      touched.current = event.pointerType === "touch";
    };
    const onKeyDown = () => {
      touched.current = false;
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [active]);
  return touched;
}

/**
 * What the selection adds to `item`’s menu. `select` is its Select or Deselect row. `group` replaces
 * the whole menu when `item` is one of several selected items.
 */
export function useSelectionRows(
  item: ItemSummary | null | undefined,
  returnFocus: () => HTMLElement | null,
): { select: ItemActions; group: { label: string; actions: ItemActions } | null } {
  const selection = useSelection();
  const several = useSeveralActions();
  if (!selection || !several || !item) return { select: {}, group: null };
  const { items } = selection;
  const isSelected = selection.has(item.path);
  const toggle = () => selection.toggle(item);
  if (!isSelected || items.length === 1) {
    return {
      select: { select: { onSelect: toggle, label: isSelected ? "Deselect" : undefined } },
      group: null,
    };
  }
  return {
    select: {},
    group: {
      label: itemsText(items.length),
      actions: {
        move: { onSelect: () => several.move(items, returnFocus()) },
        "move-to-trash": { onSelect: () => several.moveToTrash(items) },
        delete: { onSelect: () => several.deleteItems(items, returnFocus()) },
        deselect: { onSelect: toggle },
        "clear-selection": { onSelect: selection.clear },
      },
    },
  };
}

/** A selected row’s classes. Rows selected next to each other join into one block. */
export const selectedRowClass = (afterSelected: boolean, beforeSelected: boolean) =>
  cn("nido-selected", afterSelected && "rounded-t-none", beforeSelected && "rounded-b-none");

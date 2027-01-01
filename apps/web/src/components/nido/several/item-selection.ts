import type { ItemSummary } from "@nido/core/content-contract";
import { takesTyping } from "@nido/ui";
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
   * Return `true` when the press selects or deselects items so the caller skips opening the item. A
   * plain mouse click clears the selection and returns `false`. With a selection active, a tap
   * toggles the item.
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
 * Keep selected items in list order. Remove items that leave the list, for example when their
 * folder closes, so later actions skip them. Return `null` when group actions are unavailable.
 */
export function useItemSelection(listed: readonly ItemSummary[]): ItemSelection | null {
  const enabled = useSeveralActions() !== null;
  const [paths, setPaths] = useState(NONE);
  // The start of the range for Shift+click. Extending the range keeps this anchor.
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

/**
 * Let Shift+click select text in editable fields, including the rename field. Elsewhere in the
 * list, prevent it from highlighting text across rows.
 */
export function stopTextSelection(event: MouseEvent) {
  if (event.target instanceof Element && takesTyping(event.target)) return;
  if (event.shiftKey && event.button === 0) event.preventDefault();
}

/**
 * Track touch while a selection is active. Read the pointer type on press because clicks forwarded
 * from the row’s padding lose it.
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
 * Add Select or Deselect to the item’s menu. If this is one of several selected items, replace the
 * entire menu with `group`.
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

/** Join adjacent selected rows by rounding only the outer corners. */
export const selectedRowClass = (afterSelected: boolean, beforeSelected: boolean) =>
  cn("nido-selected", afterSelected && "rounded-t-none", beforeSelected && "rounded-b-none");

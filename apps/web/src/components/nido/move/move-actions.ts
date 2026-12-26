import type { ItemSummary } from "@nido/core/content-contract";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type RefObject,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";

/**
 * Where an item's name is shown, so Rename turns that name into a field and no other: the
 * sidebar's lists, a folder's Contents, and the page's breadcrumb. Each shows a name once.
 */
export type RenamePlace = "projects" | "explorer" | "pages" | "search" | "contents" | "breadcrumb";

/**
 * Rename turns `item`'s name in `place` into a field; Move opens the dialog to pick its folder.
 * `returnFocus` is the item, or the menu's button, which gets focus back when the field or the
 * dialog closes.
 */
export type MoveActions = {
  rename(item: ItemSummary, place: RenamePlace, returnFocus: HTMLElement | null): void;
  /**
   * Starts Rename on the item at `path` in `place` once it's shown there, as for a new Page about
   * to open. Starting any other rename first drops it. Stories that stub Rename leave it out.
   */
  renameWhenShown?(path: string, place: RenamePlace): void;
  move(item: ItemSummary, returnFocus: HTMLElement | null): void;
  /**
   * Whether a move from this page took the shown item from `from` to `to`, itself or with a
   * folder above it. Its own toast says so, so the open item's move toast stays out of the way.
   */
  movedHere(from: string, to: string): boolean;
};

export const MoveActionsContext = createContext<MoveActions | null>(null);

/** Null where items can't be moved, such as in the demo: Rename and Move are left out. */
export const useMoveActions = () => useContext(MoveActionsContext);

/** Whether `item` is the Nest's top, which can't be renamed, moved or moved to trash. */
export const isNestTop = (item: ItemSummary) => item.path === ".";

/** Whether an item can be offered Rename and Move: never the Nest's top. */
export const canRename = (item: ItemSummary) => !isNestTop(item);

/** The name being edited, where, and the field's state. */
export type Renaming = {
  item: ItemSummary;
  place: RenamePlace;
  /** The sentence under the field, such as a name that's taken. */
  error: string | null;
  /** Core is checking the new name, which can't be changed meanwhile. */
  busy: boolean;
  onRename(name: string): void;
  onCancel(): void;
  onEdit(): void;
};

export type RenameState = {
  editing: Renaming | null;
  /** The item a rename just gave a new path, to focus if focus was lost when it was drawn again. */
  follow: { path: string; place: RenamePlace } | null;
  /** The item whose Rename starts once it's shown in `place` (`renameWhenShown`). */
  waiting?: { path: string; place: RenamePlace } | null;
};

export const RenamingContext = createContext<RenameState>({ editing: null, follow: null });

/** The rename editing `item`'s name in `place`, if any. */
export function useRenaming(
  item: Pick<ItemSummary, "path"> | null | undefined,
  place: RenamePlace | undefined,
) {
  const { editing } = useContext(RenamingContext);
  return item && editing && editing.place === place && editing.item.path === item.path
    ? editing
    : null;
}

/**
 * A ref for the element that shows the item at `path` in `place`. Once a rename there is done,
 * the item is often drawn again under its new path; this gives it focus back if focus was lost.
 */
export function useFocusAfterRename(path: string, place: RenamePlace | undefined) {
  const { follow } = useContext(RenamingContext);
  const target = follow !== null && follow.place === place && follow.path === path ? follow : null;
  return useCallback(
    (element: HTMLElement | null) => {
      if (!target || !element || followed.has(target)) return;
      followed.add(target);
      if (document.activeElement === null || document.activeElement === document.body) {
        element.focus();
      }
    },
    [target],
  );
}

/**
 * Starts Rename on `item` in `place` once it's shown there, if `renameWhenShown` asked for it.
 * `returnFocus` is the element that gets focus back when the field closes.
 */
export function useRenameWhenShown(
  item: ItemSummary,
  place: RenamePlace,
  returnFocus: RefObject<HTMLElement | null>,
) {
  const moves = useMoveActions();
  const { waiting } = useContext(RenamingContext);
  const due = waiting?.place === place && waiting.path === item.path;
  useEffect(() => {
    if (due && moves && canRename(item)) moves.rename(item, place, returnFocus.current);
  }, [due, moves, item, place, returnFocus]);
}

/** Renames whose item has already been drawn again, so it isn't focused on later mounts. */
const followed = new WeakSet<NonNullable<RenameState["follow"]>>();

/** How long apart two taps on a touch screen can be to count as a double-tap, in milliseconds. */
const DOUBLE_TAP_MS = 500;

/**
 * The item element's events that rename it in `place`, where items can be moved: F2 when it has
 * keyboard focus (`key`), and a double-click or, on a touch screen, a double-tap (`pointer`).
 */
export function useRenameGestures(item: ItemSummary, place: RenamePlace | undefined) {
  const moves = useMoveActions();
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  if (!moves || place === undefined || !canRename(item)) return { key: {}, pointer: {} };
  return {
    key: {
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== "F2" || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        moves.rename(item, place, event.currentTarget);
      },
    },
    pointer: {
      onDoubleClick: (event: MouseEvent<HTMLElement>) =>
        moves.rename(item, place, event.currentTarget),
      onPointerUp: (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType !== "touch") return;
        const tap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
        const last = lastTap.current;
        const double =
          last !== null &&
          tap.time - last.time < DOUBLE_TAP_MS &&
          Math.hypot(tap.x - last.x, tap.y - last.y) < 24;
        lastTap.current = double ? null : tap;
        if (double) moves.rename(item, place, event.currentTarget);
      },
    },
  };
}

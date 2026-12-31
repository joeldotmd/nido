import type { ItemSummary } from "@nido/core/content-contract";
import { useCallback } from "react";
import { NEST_TOP, seenPath, seenWith, type SeenPath } from "@/api/readings";
import { parentPath } from "@/lib/nest-path";
import { queueRun } from "../move/move-runs";
import { useWorkspace } from "../workspace-context";
import type { SidebarList } from "./item-drags";

/** A drop on a folder that can accept the item. */
export type ItemDrop = {
  /** The item and its source list reading when the drag started. */
  item: ItemSummary;
  /** The destination folder and its list reading when the user drops the item. */
  folder: ItemSummary;
  /** The sidebar list that shows where the item landed. */
  list: SidebarList;
  /** Whether the row had focus when the drag started. */
  focused: boolean;
  /** Copy the item instead of moving it. */
  copy: boolean;
};

/** Call `onLanded` with the new path if the Nest is still open when the move or copy finishes. */
export type MoveDropped = (drop: ItemDrop, onLanded: (path: string) => void) => void;

/**
 * Queue drops alongside moves from the Move dialog so both respect earlier changes in the same
 * Nest. Two copies of an item into the same folder run in turn, so each gets its own name.
 */
export function useMoveDropped(): MoveDropped {
  const { id, displayName } = useWorkspace().nest;
  return useCallback(
    ({ item, folder, list, focused, copy }, onLanded) =>
      queueRun(id, displayName, {
        item,
        to: { folder: destination(item, folder), name: item.name },
        rename: false,
        copy,
        dropped: { list, focused, onLanded },
      }),
    [id, displayName],
  );
}

/**
 * For a copy beside the original, use the item’s own reading for the folder. If the item has moved
 * or changed its name since, the API then follows it and keeps the copy beside it.
 */
function destination(item: ItemSummary, folder: ItemSummary): SeenPath {
  if (folder.path === parentPath(item.path)) return seenWith(item, folder.path);
  return folder.path === "." ? NEST_TOP : seenPath(folder);
}

import type { ItemSummary } from "@nido/core/content-contract";
import { useCallback } from "react";
import { NEST_TOP, seenPath } from "@/api/readings";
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
};

/** Call `onLanded` with the new path if the Nest is still open when the move finishes. */
export type MoveDropped = (drop: ItemDrop, onLanded: (path: string) => void) => void;

/**
 * Queue drops alongside moves from the Move dialog so both respect earlier changes in the same
 * Nest.
 */
export function useMoveDropped(): MoveDropped {
  const { id, displayName } = useWorkspace().nest;
  return useCallback(
    ({ item, folder, list, focused }, onLanded) =>
      queueRun(id, displayName, {
        item,
        to: { folder: folder.path === "." ? NEST_TOP : seenPath(folder), name: item.name },
        rename: false,
        dropped: { list, focused, onLanded },
      }),
    [id, displayName],
  );
}

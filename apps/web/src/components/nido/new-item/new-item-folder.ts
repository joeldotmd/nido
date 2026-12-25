import { parentPath } from "@/lib/nest-path";
import type { WorkspaceTab } from "../workspace-context";

/** Kinds that hold items, for tabs saved before they said whether theirs can. */
const FOLDER_KINDS: ReadonlySet<WorkspaceTab["kind"]> = new Set([
  "container",
  "project",
  "repository",
]);

/**
 * Where a list's "New" puts its item: inside the item the main panel shows when it can hold
 * others, else in that item's folder. With nothing shown, or a view such as Projects or Pages, the
 * Nest's top.
 */
export function newItemFolder(
  tab: Pick<WorkspaceTab, "kind" | "path" | "canContain"> | undefined,
): string {
  if (!tab || tab.path === null) return ".";
  const inside = tab.canContain ?? FOLDER_KINDS.has(tab.kind);
  return inside ? tab.path : parentPath(tab.path);
}

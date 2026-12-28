import type { ItemSummary } from "@nido/core/content-contract";
import { NEST_TOP, seenPath, seenWith, type SeenPath } from "@/api/readings";
import { parentPath } from "@/lib/nest-path";
import type { WorkspaceTab } from "../workspace-context";

/** Kinds that hold items, for tabs saved before they said whether theirs can. */
const FOLDER_KINDS: ReadonlySet<WorkspaceTab["kind"]> = new Set([
  "container",
  "project",
  "repository",
]);

/**
 * Where a list's "New" puts its item: inside the item the main panel shows when it can hold others,
 * else in that item's folder. With nothing shown, or a view such as Projects or Pages, the Nest's
 * top. The path and reading come from the tab's last matching item, even after it goes to the
 * trash. Keep the ID only when the item itself is the destination. If no item matches, send the
 * tab’s path without a reading.
 */
export function newItemFolder(
  tab: Pick<WorkspaceTab, "key" | "kind" | "path" | "canContain"> | undefined,
  item: ItemSummary | null,
): SeenPath {
  if (!tab || tab.path === null) return NEST_TOP;
  const inside = tab.canContain ?? FOLDER_KINDS.has(tab.kind);
  const folder = (path: string) => (inside ? path : parentPath(path));
  const shown = item !== null && (item.id === tab.key || item.path === tab.key) ? item : null;
  if (shown !== null) return inside ? seenPath(shown) : seenWith(shown, folder(shown.path));
  return { path: folder(tab.path), seen: null, id: null };
}

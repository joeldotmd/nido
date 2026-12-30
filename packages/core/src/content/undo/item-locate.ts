import { join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readNestCatalog } from "../catalog-items.js";
import { loadCatalogIndex } from "../catalog-state.js";
import type { UndoItemPlace } from "../content-contract.js";
import { buildIdMap } from "../id-map.js";
import { loadIdentityRecords } from "../item-identity-records.js";
import { TRANSFER_RECORDS_RELATIVE_DIR } from "../transfer-state.js";
import { TransferSourceRecordSchema } from "../transfer-types.js";
import { readTrashEntry, readTrashRows, TRASH_RELATIVE_DIR } from "../trash-state.js";
import { jsonFilesIn } from "./undone-changes.js";

const absolute = (nestRoot: string, path: string) => join(nestRoot, ...path.split("/"));

/** Whether a move took what was at `path`, or a folder it was in, to another Nest. */
export async function hasLeftNest(nestRoot: string, path: string): Promise<boolean> {
  return (await jsonFilesIn(nestRoot, TRANSFER_RECORDS_RELATIVE_DIR)).some((json) => {
    const { success, data } = TransferSourceRecordSchema.safeParse(json);
    if (!success || data.outcome === "rolled-back") return false;
    return path === data.sourcePath || path.startsWith(`${data.sourcePath}/`);
  });
}

/**
 * Use the IDs known at `path` to look for the item in the Nest and its trash. Return `"gone"` only
 * after ruling out both locations and a move to another Nest, and `null` if there’s no known ID or the search is inconclusive.
 */
export async function locateItem(
  nestRoot: string,
  path: string,
): Promise<UndoItemPlace | "gone" | null> {
  const ids = new Set<string>();
  for (const { id, path: at } of await loadIdentityRecords(nestRoot)) if (at === path) ids.add(id);
  for (const entry of (await loadCatalogIndex(nestRoot))?.entries ?? []) {
    if (entry.path === path && entry.id) ids.add(entry.id);
  }
  if (ids.size === 0) return null;
  const catalog = await readNestCatalog(nestRoot, nodeFileSystem, { fresh: true });
  const present = await buildIdMap(nestRoot, { catalog });
  for (const id of ids) {
    // The ID map can outlive a deleted item. Check that the path still exists.
    const at = present.get(id);
    if (at !== undefined && (await nodeFileSystem.stat(absolute(nestRoot, at)))) {
      return { in: "nest", path: at };
    }
  }
  const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
  const rows = await readTrashRows(nodeFileSystem, trashFolder);
  for (const row of rows) {
    if (row.damaged) continue;
    const { record } = await readTrashEntry(nodeFileSystem, trashFolder, row.id);
    // A trash record can omit the item’s ID. Check whether the item or a parent folder went to
    // trash at this path.
    if (record && (path === record.path || path.startsWith(`${record.path}/`))) {
      return { in: "trash" };
    }
    if (record?.ids.some(({ id }) => ids.has(id))) return { in: "trash" };
  }
  // An unreadable folder could still contain the item.
  if (catalog.unreadable?.length || rows.some((row) => row.damaged)) return null;
  if (await hasLeftNest(nestRoot, path)) return null;
  return "gone";
}

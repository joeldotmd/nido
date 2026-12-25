import { join } from "node:path";
import type { FileSystem } from "../filesystem/filesystem.js";
import type { SortOrder } from "./content-contract.js";
import { sortItems } from "./item-sort.js";
import { itemSummary } from "./item-summary.js";
import type { DiscoveryEntry } from "./types.js";

/** Sorts a copy and reads file details only for time or size comparisons. */
export async function sortEntries<T>(
  rootPath: string,
  items: T[],
  entryOf: (item: T) => DiscoveryEntry,
  order: SortOrder,
  fs: Pick<FileSystem, "describe">,
): Promise<T[]> {
  const needsDetails = order.by !== "name" && order.by !== "kind";
  const sortable = await Promise.all(
    items.map(async (item) => {
      const entry = entryOf(item);
      const details = needsDetails ? await fs.describe?.(join(rootPath, entry.path)) : null;
      return { item, ...itemSummary({ entry, details: details ?? {} }) };
    }),
  );
  return sortItems(sortable, order).map(({ item }) => item);
}

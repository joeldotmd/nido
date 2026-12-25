import type { ItemSummary, UploadItem } from "@nido/core/content-contract";
import type { UploadEntry } from "@/api/upload-queries";

/** What a file picker chose: the items it puts in the folder, and each file with its path. */
export type PickedUpload = { items: UploadItem[]; entries: UploadEntry[] };

/** The item a path belongs to: its first part. Paths are relative to the folder uploaded into. */
export const topName = (path: string) => path.split("/", 1)[0] ?? path;

/** Group nested files by their first path segment. Top-level files remain individual items. */
export function uploadOf(entries: UploadEntry[]): PickedUpload {
  const items = new Map<string, UploadItem>();
  for (const { path } of entries) {
    const name = topName(path);
    if (!items.has(name)) items.set(name, { name, kind: path.includes("/") ? "folder" : "file" });
  }
  return { items: [...items.values()], entries };
}

/**
 * A folder picker gives each file its path from the chosen folder's name (`webkitRelativePath`),
 * so the folder is the one item. A browser gives nothing for an empty folder, so it can't be
 * uploaded this way.
 */
export function pickedUpload(files: Iterable<File>): PickedUpload {
  return uploadOf([...files].map((file) => ({ path: file.webkitRelativePath || file.name, file })));
}

/** Only the items of `picked` named in `names`, as for Retry. */
export function onlyNamed(picked: PickedUpload, names: ReadonlySet<string>): PickedUpload {
  return {
    items: picked.items.filter((item) => names.has(item.name)),
    entries: picked.entries.filter((entry) => names.has(topName(entry.path))),
  };
}

/**
 * Whether `item` holds items, for Upload and a zip Download. A link to a folder doesn't: it can't
 * be zipped or uploaded through.
 */
export const holdsItems = (item: ItemSummary) => item.size === null && item.canContain;

/**
 * The catalog keeps entries under unreadable folders because the scan can't tell whether those
 * items are gone.
 */

import { posix } from "node:path";
import type { CatalogEntry } from "./catalog-types.js";

/**
 * Returns the expected current path of a previously indexed item at or below an unreadable
 * folder, or `undefined` for any other path.
 */
export type PlaceOfUnseen = (path: string) => string | undefined;

/**
 * Paths stay the same unless the scan finds the same file system object at a new path.
 * When a folder moves, its contents keep their paths relative to it.
 */
export function placeOfUnseen(
  unreadable: readonly string[],
  currentByPath: ReadonlyMap<string, CatalogEntry>,
  previousByObject: ReadonlyMap<string, CatalogEntry>,
): PlaceOfUnseen {
  const places = new Map(unreadable.map((path) => [path, path]));
  for (const path of unreadable) {
    const objectKey = currentByPath.get(path)?.objectKey;
    const before = objectKey ? previousByObject.get(objectKey) : undefined;
    if (!before || before.status === "missing" || before.path === path) continue;
    // A different folder now occupies this path, so it can't inherit the previous folder's
    // contents.
    if (places.get(path) === path) places.delete(path);
    places.set(before.path, path);
  }

  return (path) => {
    if (places.size === 0) return undefined;
    for (let folder = path; folder !== "."; folder = posix.dirname(folder)) {
      const place = places.get(folder);
      if (place !== undefined) return place + path.slice(folder.length);
    }
    return undefined;
  };
}

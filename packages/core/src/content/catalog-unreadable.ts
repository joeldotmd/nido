/**
 * The catalog keeps entries under unreadable folders because the scan can't tell whether those
 * items are gone.
 */

import { posix } from "node:path";
import type { CatalogEntry, ItemIdentityRecord } from "./catalog-types.js";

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

/**
 * A file can't have received an ID that predates it. The UUIDv7 encodes when the ID was
 * issued, and `objectKey` ends with the file's creation time in nanoseconds.
 * Returns false if the file's creation time is unknown.
 */
function isOlderThan(id: string, entry: CatalogEntry): boolean {
  const birthtimeNs = entry.objectKey?.split(":").at(2);
  if (!birthtimeNs || birthtimeNs === "0") return false;
  const createdAtMs = Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
  return createdAtMs < Number(BigInt(birthtimeNs) / 1_000_000n);
}

/**
 * When an unreadable folder moves, path lookup can give its items' IDs to their replacements.
 * Remove those IDs from the scan entries in place so the records can follow the folder.
 * Return IDs assigned at their current paths since the last index so those records stay put.
 */
export function returnBorrowedIds(
  records: readonly ItemIdentityRecord[],
  placeOf: PlaceOfUnseen,
  unreadable: readonly string[],
  currentByPath: ReadonlyMap<string, CatalogEntry>,
  previousByPath: ReadonlyMap<string, CatalogEntry>,
): Set<string> {
  const newlyGiven = new Set<string>();
  for (const { id, path } of records) {
    const place = placeOf(path);
    if (place === path) continue;
    // Path lookup still holds outside the moved folder's old and new paths.
    const movedHere = unreadable.some((folder) => path === folder || path.startsWith(`${folder}/`));
    if (place === undefined && !movedHere) continue;
    const before = previousByPath.get(path);
    const current = currentByPath.get(path);
    if (!current || current.id !== id) {
      // The scan can't see inside the folder. An ID absent at this path in the last index
      // was assigned here after the move.
      if (movedHere && before?.id !== id) newlyGiven.add(id);
      continue;
    }
    // The same file system object keeps its ID whether it moved back out or never left.
    if (before?.objectKey !== undefined && before.objectKey === current.objectKey) continue;
    if (before?.id === id || isOlderThan(id, current)) delete current.id;
    else newlyGiven.add(id);
  }
  return newlyGiven;
}

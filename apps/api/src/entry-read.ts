import { trashedReadRoot } from "@nido/core";

/**
 * `entry`, a trash entry's ID, on a read route: the read is of a trashed item, and `path` is where
 * the item was, or something under it. Any text but an empty one is taken; an ID that isn't an
 * entry's is `not-in-trash`. Routes that write never take it.
 */
export const entryProperty = { entry: { type: "string", minLength: 1 } } as const;

export type EntryQuery = { entry?: string };

/** Where a read goes: the root and path to read, and how its answer's paths are placed back. */
export type ReadRoot = { root: string; path: string; place(path: string): string };

/**
 * The Nest's root and `path`, or with `entry`, the entry's `item/` folder and the path in it
 * (`trashedReadRoot`): rooted there, a read can't leave the entry and refuses a symlink.
 */
export async function readRootOf(
  nestRoot: string,
  path: string,
  entry: string | undefined,
): Promise<ReadRoot> {
  if (entry === undefined) return { root: nestRoot, path, place: (placed) => placed };
  return trashedReadRoot(nestRoot, entry, path);
}

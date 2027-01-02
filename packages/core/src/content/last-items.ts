import { resolve } from "node:path";
import { openHistoryTail, type HistoryTail } from "./history-tail.js";

/** An item that moved: its ID, and where the last move left it. */
export type MovedItem = Readonly<{ id: string; path: string }>;

/**
 * Finds the item last at a path of a Nest, when it moved away from it. Keeps what the content
 * history says between calls. A call reads only what was added to the history since the one before,
 * and all of it again once the history shrank or was replaced. Lines that can't be read are skipped.
 */
export type LastItemIndex = {
  /** By each path an item moved away from, unless something else was there after it. */
  movedFrom(nestRoot: string): Promise<ReadonlyMap<string, MovedItem>>;
};

type Kept = {
  tail: HistoryTail;
  movedFrom: Map<string, MovedItem>;
  /**
   * The same items by ID and where they are, as two can have been at one path. One object for each,
   * so a move counts for all its paths.
   */
  movedTo: Map<string, { id: string; path: string }>;
};

async function readOn(root: string, kept: Kept | null): Promise<Kept> {
  const { tail, movedFrom, movedTo } = kept ?? {
    tail: await openHistoryTail(root, { offset: 0, objectKey: null }),
    movedFrom: new Map(),
    movedTo: new Map(),
  };
  const events = await tail.read();
  if (events === "reset") return readOn(root, null);
  for (const { id, fromPath, path } of events) {
    if (path === undefined) continue;
    // Something was there after the item that moved away.
    movedFrom.delete(path);
    if (fromPath === undefined) continue;
    movedFrom.delete(fromPath);
    // Without an ID, nothing tells whether the item at the new path is still the same one.
    if (id === undefined) continue;
    // A copy can have the ID of its original, so the moves are followed path by path, not by ID.
    const item = movedTo.get(`${id} ${fromPath}`) ?? { id, path };
    movedTo.delete(`${id} ${fromPath}`);
    item.path = path;
    movedFrom.set(fromPath, item);
    movedTo.set(`${id} ${path}`, item);
  }
  return { tail, movedFrom, movedTo };
}

export function createLastItemIndex(): LastItemIndex {
  const nests = new Map<string, Promise<Kept | null>>();
  return {
    async movedFrom(nestRoot) {
      const root = resolve(nestRoot);
      // One read at a time, so that no event is taken twice or out of order.
      const before = nests.get(root) ?? Promise.resolve(null);
      const reading = before.then((kept) => readOn(root, kept));
      // After a failed read, the next one starts over.
      nests.set(
        root,
        reading.catch(() => null),
      );
      return (await reading).movedFrom;
    },
  };
}

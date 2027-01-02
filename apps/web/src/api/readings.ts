import type { ItemSummary } from "@nido/core/content-contract";
import { parentPath } from "@/lib/nest-path";
import { ApiError } from "./api-client";

/**
 * Keep the path with the response’s `nido-move-count` reading so the API can follow later moves.
 * Keep the item’s ID when available so we can look it up again after a refusal.
 */
export type SeenPath = { path: string; seen: string | null; id?: string | null };

/** A symbol keeps the reading on copies made with `{ ...item }` and out of JSON. */
const SEEN = Symbol("seen");

/** Attach the reading to each object in the response and return the original response. */
export function markRead<T>(answer: T, seen: string | null): T {
  // Leave the objects unchanged when the response has no reading. `readingOf` already returns null
  // for unmarked objects.
  if (seen === null) return answer;
  const mark = (value: unknown) => {
    if (typeof value !== "object" || value === null) return;
    (value as { [SEEN]?: string | null })[SEEN] = seen;
    for (const inner of Object.values(value)) mark(inner);
  };
  mark(answer);
  return answer;
}

/** The object's reading, or null if it has none. */
export function readingOf(item: object): string | null {
  return (item as { [SEEN]?: string | null })[SEEN] ?? null;
}

/** Pair the item's path with the reading from its answer, and its ID when it has one. */
export function seenPath(item: { path: string; id?: string | null }): SeenPath {
  return { path: item.path, seen: readingOf(item), id: item.id ?? null };
}

/** Use the item's reading for a path from the same answer, such as its parent folder. */
export function seenWith(item: object, path: string): SeenPath {
  return { path, seen: readingOf(item), id: null };
}

/** A destination and its listing entry. The Nest root has no entry. */
export type PickedPlace = SeenPath & { item?: ItemSummary };

export const pickedPlace = (item: ItemSummary): PickedPlace => ({ ...seenPath(item), item });

/**
 * When copying an item into its own folder, use the item’s `seen` value for both paths. That lets
 * the API keep the copy beside the original if the item moved or was renamed during the drag.
 */
export function besideItem(item: { path: string }, folder: SeenPath): SeenPath {
  return folder.path === parentPath(item.path) ? seenWith(item, folder.path) : folder;
}

/** Omit the request field when the path has no reading. */
export function seenField(at: SeenPath, field = "seen"): Record<string, string> {
  return at.seen === null ? {} : { [field]: at.seen };
}

/** Check whether the API rejected the reading or reported that the original item is gone. */
export function isPathRefusal(error: unknown): error is ApiError {
  return (
    error instanceof ApiError && (error.code === "reading-stale" || error.code === "item-gone")
  );
}

const refusedListeners = new Set<(nestId: string) => void>();

/** Notify subscribers which Nest’s lists need refreshing after a path refusal. */
export function onPathRefused(listener: (nestId: string) => void): () => void {
  refusedListeners.add(listener);
  return () => refusedListeners.delete(listener);
}

/**
 * Index refreshed paths by Nest, original path, and reading. An open dialog can then retry with the
 * updated path even if it still holds the original.
 */
const fresh = new Map<string, SeenPath>();
const freshKey = (nestId: string, at: SeenPath) => `${nestId}\n${at.path}\n${at.seen ?? ""}`;

/** Return the latest path we found after a refusal, or `at` if it hasn’t changed. */
export function freshPath(nestId: string, at: SeenPath): SeenPath {
  let now = at;
  for (let hops = 0; hops < 100; hops += 1) {
    const next = fresh.get(freshKey(nestId, now));
    if (!next || next === now) return now;
    now = next;
  }
  return now;
}

/**
 * Send the action once using the latest paths. If the API rejects a path, notify listeners and
 * refresh the paths for the user’s next attempt. Report the error without repeating the action.
 */
export async function withFreshPaths<T>(
  nestId: string,
  paths: readonly SeenPath[],
  readAgain: (nestId: string, at: SeenPath) => Promise<SeenPath>,
  send: (paths: SeenPath[]) => Promise<T>,
): Promise<T> {
  const now = paths.map((at) => freshPath(nestId, at));
  try {
    return await send(now);
  } catch (error) {
    if (!isPathRefusal(error)) throw error;
    for (const listener of refusedListeners) listener(nestId);
    const again = await Promise.allSettled(now.map((at) => readAgain(nestId, at)));
    again.forEach((result, index) => {
      if (result.status === "fulfilled") fresh.set(freshKey(nestId, now[index]!), result.value);
    });
    // Show the lookup error if the refresh fails so the user knows when to choose another item.
    const gone = again.find((result) => result.status === "rejected");
    if (gone) throw (gone as PromiseRejectedResult).reason;
    throw error;
  }
}

// Keep title saves outside the field so they stay in order before the editor loads and after the
// field unmounts.
const last = new Map<string, Promise<void>>();

/** Identify the page by Nest and page ID. Use its path until it has an ID. */
export function titleKey(nestId: string, id: string | null, path: string): string {
  return `${nestId}\n${id ?? `path:${path}`}`;
}

/**
 * Save each page’s titles in submission order. The API uses the reading sent with each path to
 * follow moves from earlier saves.
 */
export function queueTitleSave<T>(key: string, write: () => Promise<T>): Promise<T> {
  const before = last.get(key) ?? Promise.resolve();
  const result = before.then(write);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  last.set(key, settled);
  void settled.then(() => {
    if (last.get(key) === settled) last.delete(key);
  });
  return result;
}

/** In tests, wait for all title saves queued so far to finish. */
export async function titleSavesSettled(): Promise<void> {
  await Promise.all(last.values());
}

/** Clear kept paths between tests. */
export function forgetReadings(): void {
  fresh.clear();
  last.clear();
}

/** The Nest root never moves, so it needs no reading. */
export const NEST_TOP: SeenPath = { path: ".", seen: null, id: null };

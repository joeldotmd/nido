import { posix, relative, resolve, sep } from "node:path";
import type { RegisteredNest } from "@nido/core";

/**
 * Runs the writes to one page one at a time. Core's writes check the file hasn't changed, then
 * replace it; two writes to one file in this process could both pass the check before either
 * replaces it, and the last one would win while both answered saved.
 */
export type PageQueue = {
  /**
   * Runs `work` once every write queued before it under `key` has finished: a page's ID, which
   * a page save follows when the page moves, or where the page is (`pageKey`).
   */
  queued<Result>(key: string, work: () => Promise<Result>): Promise<Result>;
};

export function createPageQueue(): PageQueue {
  // The last write waiting or running under each key.
  const queues = new Map<string, Promise<unknown>>();
  return {
    queued(id, work) {
      const running = (queues.get(id) ?? Promise.resolve()).then(work);
      const settled = running.then(
        () => undefined,
        () => undefined,
      );
      queues.set(id, settled);
      void settled.then(() => {
        if (queues.get(id) === settled) queues.delete(id);
      });
      return running;
    },
  };
}

/**
 * Give equivalent paths the same queue key without reading the file.
 * For example, Trip, Trip/, ./Trip and Trip/page.md all share one queue.
 */
export function pageKey(nest: RegisteredNest, path: string): string {
  const root = resolve(nest.rootPath);
  const at = relative(root, resolve(root, path)).split(sep).join("/") || ".";
  return `${nest.id}:${posix.basename(at) === "page.md" ? posix.dirname(at) : at}`;
}

/**
 * A value save may add a choice to the parent Collection. Return the parent
 * folder's queue key, or null for the Nest's own page.
 */
export function itemFolderKey(nest: RegisteredNest, path: string): string | null {
  const at = pageKey(nest, path).slice(nest.id.length + 1);
  return at === "." ? null : `${nest.id}:${posix.dirname(at)}`;
}

/** Runs `work` in `queue` for the page at `path`. Where nothing is there, `work` answers why. */
export function queuedAtPath<Result>(
  queue: PageQueue,
  nest: RegisteredNest,
  path: string,
  work: () => Promise<Result>,
): Promise<Result> {
  return queue.queued(pageKey(nest, path), work);
}

import { unwatchFile, watchFile } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { watchDirectoryTree } from "../filesystem/directory-watch.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { HISTORY_RELATIVE_PATH, INDEX_RELATIVE_PATH, loadCatalogIndex } from "./catalog-state.js";
import type { CatalogEvent } from "./catalog-types.js";
import type { NestChangeEvent } from "./content-contract.js";
import { openHistoryTail } from "./history-tail.js";
import { TRASH_RELATIVE_DIR } from "./trash-state.js";

export type WatchNestChangesOptions = {
  /** How long the feed waits for changes to stop before telling them. */
  debounceMs?: number;
  /** The longest it waits while changes keep coming. */
  maxWaitMs?: number;
  /**
   * How often the history and catalog files and the trash's entries are checked, as they sit
   * inside `.nido`.
   */
  pollMs?: number;
};

export type NestChangeFeed = { close(): void };

/** What one history event means for what's shown. */
export function historyChanges(event: CatalogEvent): NestChangeEvent[] {
  const { id, path, fromPath } = event;
  if (!path) return [];
  if (event.type === "deleted") return [{ type: "deleted", id: id ?? null, path }];
  if (event.type === "moved" && fromPath) {
    // Without an ID the move can only be told as a delete and a create.
    return id
      ? [{ type: "moved", id, fromPath, path }]
      : [
          { type: "deleted", id: null, path: fromPath },
          { type: "item-changed", path, id: null },
        ];
  }
  return [{ type: "item-changed", path, id: id ?? null }];
}

/**
 * Leaves revisions out, so an edit to an item isn't a catalog change. Returns null without a
 * catalog.
 */
async function catalogEntries(nestRoot: string): Promise<string | null> {
  const index = await loadCatalogIndex(nestRoot).catch(() => null);
  if (!index) return null;
  return JSON.stringify(
    index.entries.map(({ path, kind, status, id }) => [path, kind, status, id]),
  );
}

/** Read only entry names. Treat missing, damaged, or symlinked trash folders as empty. */
async function trashEntryNames(nestRoot: string): Promise<string> {
  const folder = join(nestRoot, TRASH_RELATIVE_DIR);
  try {
    if (!(await lstat(folder)).isDirectory()) return "";
    const entries = await readdir(folder, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .join("/");
  } catch {
    return "";
  }
}

/**
 * Folder changes are coalesced per folder. Moves, deletes and IDs come from the catalog's history,
 * so without one a move shows as changes to two folders. Any change to the trash's entries, by
 * anyone, emits `trash-changed`.
 */
export async function watchNestChanges(
  nestRoot: string,
  onEvent: (event: NestChangeEvent) => void,
  options: WatchNestChangesOptions = {},
): Promise<NestChangeFeed> {
  const root = resolve(nestRoot);
  const debounceMs = options.debounceMs ?? 150;
  const maxWaitMs = options.maxWaitMs ?? 1000;
  const pollMs = options.pollMs ?? 500;
  const folders = new Set<string>();
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let burstStartedAt: number | undefined;
  // Set when the catalog file changed, so a folder change doesn't reload the whole catalog.
  let catalogTouched = true;
  let flushing: Promise<void> = Promise.resolve();

  const emit = (event: NestChangeEvent) => {
    if (closed) return;
    try {
      onEvent(event);
    } catch {
      // A failing listener doesn't stop the feed or the rest of the batch.
    }
  };

  async function flush(): Promise<void> {
    const changed = [...folders].sort();
    folders.clear();
    for (const path of changed) emit({ type: "folder-changed", path });

    const history = await tail.read();
    if (history === "reset") emit({ type: "reset" });
    else for (const event of history) historyChanges(event).forEach(emit);

    // Refresh watchers for new or replaced folders. Retry failed scans on the next change.
    if (changed.length > 0 && !closed) {
      const started = await tree
        .refresh(changed.map((path) => resolve(root, path)))
        .catch(() => []);
      // Report newly watched folders again to catch writes that preceded the watcher. Repeat until
      // no new watchers start.
      for (const directory of started) {
        folders.add(resolvePathWithinRoot(root, directory).relativePath);
      }
      if (started.length > 0) schedule();
    }

    // Every cataloging pass rewrites the catalog; only a change to its entries counts.
    if (catalogTouched) {
      catalogTouched = false;
      const entries = await catalogEntries(root);
      if (entries !== lastEntries) {
        lastEntries = entries;
        emit({ type: "catalog-changed" });
      }
    }
  }

  function schedule(): void {
    if (closed) return;
    if (timer) clearTimeout(timer);
    burstStartedAt ??= Date.now();
    const wait = Math.min(debounceMs, Math.max(0, burstStartedAt + maxWaitMs - Date.now()));
    timer = setTimeout(() => {
      timer = undefined;
      burstStartedAt = undefined;
      // A failed read may have lost changes, so the listener starts over.
      flushing = flushing.then(flush).catch(() => emit({ type: "reset" }));
    }, wait);
  }

  const tail = await openHistoryTail(root);
  let lastEntries = await catalogEntries(root);
  const tree = await watchDirectoryTree(root, (directory) => {
    folders.add(resolvePathWithinRoot(root, directory).relativePath);
    schedule();
  });
  const historyPath = join(root, HISTORY_RELATIVE_PATH);
  const indexPath = join(root, INDEX_RELATIVE_PATH);
  const watchOptions = { interval: pollMs, persistent: false };
  watchFile(historyPath, watchOptions, schedule);
  const onCatalog = () => {
    catalogTouched = true;
    schedule();
  };
  watchFile(indexPath, watchOptions, onCatalog);
  // The history or catalog may have changed before the polling took its first look.
  schedule();

  // Each trashed item gets a new entry ID, so the names alone show every move to trash, restore
  // and delete. A change inside an entry isn't seen, and nothing shown depends on one.
  let lastTrash = await trashEntryNames(root);
  let checkingTrash = false;
  const trashPoll = setInterval(() => {
    if (checkingTrash || closed) return;
    checkingTrash = true;
    void trashEntryNames(root)
      .then((names) => {
        if (names === lastTrash) return;
        lastTrash = names;
        emit({ type: "trash-changed" });
      })
      .finally(() => {
        checkingTrash = false;
      });
  }, pollMs);
  trashPoll.unref?.();

  return {
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      clearInterval(trashPoll);
      tree.close();
      unwatchFile(historyPath, schedule);
      unwatchFile(indexPath, onCatalog);
    },
  };
}

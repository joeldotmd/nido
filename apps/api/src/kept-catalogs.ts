import {
  pageFolders,
  readNestCatalog,
  type NestCatalog,
  type PageFolders,
  type PageHeadCache,
  type RegisteredNest,
} from "@nido/core";
import type { NestChangeHub } from "./nest-change-hub.js";

export type KeptCatalogs = {
  /** The Nest's items, read fresh: shared while the Nest is watched and its files haven't changed. */
  get(nest: RegisteredNest): Promise<NestCatalog>;
  /**
   * What a Pages-only list keeps, from `catalog`: made once per catalog and kept with it, so it's
   * replaced when the catalog is.
   */
  pageFolders(catalog: NestCatalog): PageFolders;
  /** Drops the Nest's kept read, after a write the watcher hasn't told yet. */
  forget(nestId: string): void;
};

/**
 * Files are authoritative. Share one fresh read in memory per watched Nest, keyed by its
 * `filesGeneration` so the read started after the latest reported change. A `folder-changed` event,
 * a `reset` or the end of the watch replaces it. Drop a failed read and fail that request. Never
 * write the catalog to disk.
 *
 * Read unwatched Nests on every request because nothing would say when to drop the result. This
 * includes watcher startup, when a read could miss a change that no later event reports.
 *
 * Use the lists' shared `headCache` for Page IDs so each Page is read only once until its file
 * changes. Derive the Pages-only folder set once per catalog and keep it for that catalog's
 * lifetime.
 */
export function createKeptCatalogs(hub: NestChangeHub, headCache: PageHeadCache): KeptCatalogs {
  const kept = new Map<string, { filesGeneration: number; catalog: Promise<NestCatalog> }>();
  // Keyed by the catalog itself, so a set goes when nothing holds its catalog any more.
  const folders = new WeakMap<NestCatalog, PageFolders>();
  return {
    get(nest) {
      const read = () => readNestCatalog(nest.rootPath, undefined, { fresh: true, headCache });
      const state = hub.state(nest.id);
      if (!state) {
        kept.delete(nest.id);
        return read();
      }
      const entry = kept.get(nest.id);
      if (entry?.filesGeneration === state.filesGeneration) return entry.catalog;
      // The counter is read before the read starts, so a change during the read makes the next
      // request read the Nest again.
      const next = { filesGeneration: state.filesGeneration, catalog: read() };
      kept.set(nest.id, next);
      next.catalog.catch(() => {
        if (kept.get(nest.id) === next) kept.delete(nest.id);
      });
      return next.catalog;
    },
    pageFolders(catalog) {
      let set = folders.get(catalog);
      if (!set) {
        set = pageFolders(catalog);
        folders.set(catalog, set);
      }
      return set;
    },
    forget(nestId) {
      kept.delete(nestId);
    },
  };
}

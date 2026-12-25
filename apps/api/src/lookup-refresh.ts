import {
  refreshNestCatalog,
  type RefreshNestCatalogOptions,
  type RegisteredNest,
} from "@nido/core";

/** Refreshes a Nest's catalog for a lookup by ID that missed (`findItemById`'s `refresh`). */
export type LookupRefresh = (nest: RegisteredNest) => Promise<unknown>;

/**
 * A refresh for lookups by ID. Lookups that miss in one Nest at the same time share one refresh,
 * as a second would only wait for the catalog the first holds.
 */
export function createLookupRefresh(
  refresh: (
    rootPath: string,
    options: RefreshNestCatalogOptions,
  ) => Promise<unknown> = refreshNestCatalog,
): LookupRefresh {
  const running = new Map<string, Promise<unknown>>();
  return (nest) => {
    const shared = running.get(nest.id);
    if (shared) return shared;
    const started = refresh(nest.rootPath, { source: "on-demand" });
    running.set(nest.id, started);
    const done = () => {
      if (running.get(nest.id) === started) running.delete(nest.id);
    };
    started.then(done, done);
    return started;
  };
}

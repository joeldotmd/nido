import { buildIdMap, identityRecordsStamp, type IdMap, type RegisteredNest } from "@nido/core";
import type { KeptCatalogs } from "./kept-catalogs.js";
import type { PathLog } from "./path-log.js";
import type { NestChangeHub } from "./nest-change-hub.js";

export type KeptIdMaps = {
  /** The Nest's kept ID map, or a new one when it isn't watched or changed since. */
  get(nest: RegisteredNest): Promise<IdMap>;
  /**
   * Maps for `findItemById`, which adds the ones it builds; `keep` then keeps those still valid.
   * `freshIdMap` gives a Nest's map built from its files: the kept one when it was, else one from
   * the Nest's shared walk.
   */
  lookup(nests: readonly RegisteredNest[]): Promise<{
    idMaps: Map<string, IdMap>;
    freshIdMap(nest: RegisteredNest): Promise<IdMap>;
    keep(): void;
  }>;
  /**
   * Drops the Nest's map and its kept read, after a write the watcher hasn't told yet: a map built
   * from that read again would miss what the write changed, such as an ID new in a file's
   * frontmatter.
   */
  forget(nestId: string): void;
};

type KeptIdMap = { generation: number; recordsStamp: string; moves: number; idMap: IdMap };

/**
 * Share ID maps only while watching the Nest. A Nest change or a record written by any process
 * invalidates the map. Without a watcher, rebuild on every request because files may have changed.
 * If an ID is missing, a map built by walking the Nest already counts as a fresh lookup. Only an
 * indexed map needs another walk before the Nest changes.
 */
export function createKeptIdMaps(
  hub: NestChangeHub,
  catalogs: KeptCatalogs,
  /**
   * Reuse an ID map only if no title save has started or finished in this Nest since the map was
   * built.
   */
  counts: Pick<PathLog, "stamp">,
): KeptIdMaps {
  const kept = new Map<string, KeptIdMap>();
  // The maps built from a walk, not the index.
  const fromScratch = new WeakSet<IdMap>();
  // Counts `forget` calls, so a map built before one isn't kept after it.
  let forgets = 0;

  async function valid(nest: RegisteredNest): Promise<IdMap | undefined> {
    const entry = kept.get(nest.id);
    if (!entry) return undefined;
    if (
      entry.generation === hub.state(nest.id)?.generation &&
      entry.moves === counts.stamp(nest.id) &&
      entry.recordsStamp === (await identityRecordsStamp(nest.rootPath))
    ) {
      return entry.idMap;
    }
    if (kept.get(nest.id) === entry) kept.delete(nest.id);
    return undefined;
  }

  /** What a map built from now on must match to be kept; taken before the first `await`. */
  async function snapshot(nests: readonly RegisteredNest[]) {
    const position = hub.position();
    const forgetsBefore = forgets;
    const moves = new Map(nests.map((nest) => [nest.id, counts.stamp(nest.id)]));
    const stamps = new Map<string, string>();
    for (const nest of nests) stamps.set(nest.id, await identityRecordsStamp(nest.rootPath));
    /**
     * Keeps the maps built since while nothing changed: a Nest whose generation is past `position`
     * changed while its map was built.
     */
    return (maps: Map<string, IdMap>) => {
      for (const [nestId, idMap] of maps) {
        const generation = hub.state(nestId)?.generation;
        const recordsStamp = stamps.get(nestId);
        if (
          generation === undefined ||
          recordsStamp === undefined ||
          generation > position ||
          forgets !== forgetsBefore ||
          moves.get(nestId) !== counts.stamp(nestId) ||
          counts.stamp(nestId) % 2 === 1
        ) {
          kept.delete(nestId);
        } else {
          kept.set(nestId, { generation, recordsStamp, moves: counts.stamp(nestId), idMap });
        }
      }
    };
  }

  return {
    async get(nest) {
      const keeping = snapshot([nest]);
      const cached = await valid(nest);
      if (cached) return cached;
      const keep = await keeping;
      const idMap = await buildIdMap(nest.rootPath);
      keep(new Map([[nest.id, idMap]]));
      return idMap;
    },
    async lookup(nests) {
      const keeping = snapshot(nests);
      const idMaps = new Map<string, IdMap>();
      for (const nest of nests) {
        const idMap = await valid(nest);
        if (idMap) idMaps.set(nest.id, idMap);
      }
      const keep = await keeping;
      return {
        idMaps,
        async freshIdMap(nest) {
          const current = await valid(nest);
          if (current && fromScratch.has(current)) return current;
          const idMap = await buildIdMap(nest.rootPath, { catalog: await catalogs.get(nest) });
          fromScratch.add(idMap);
          return idMap;
        },
        keep: () => keep(idMaps),
      };
    },
    forget(nestId) {
      forgets += 1;
      kept.delete(nestId);
      catalogs.forget(nestId);
    },
  };
}

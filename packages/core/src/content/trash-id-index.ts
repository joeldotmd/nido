import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { loadRegisteredNests, type RegisteredNest } from "./catalog-home.js";
import {
  readTrashEntry,
  readTrashRows,
  trashFolderState,
  TRASH_RELATIVE_DIR,
} from "./trash-state.js";
import type { TrashEntry } from "./trash-types.js";

/** Where a trashed item with an ID is: its Nest, its entry, and the ID's path when it was trashed. */
export type TrashedById = {
  nest: RegisteredNest;
  entry: TrashEntry;
  /** True when the ID is the trashed item's own; false when it's something inside it. */
  own: boolean;
  path: string;
};

type Held = Omit<TrashedById, "nest">;

/** One Nest's trashed IDs, and the entry folder names they were read from. */
type NestIds = { names: string; ids: Promise<Map<string, Held>> };

/** Every ID the trash records of the Nest hold, the newest entry's for an ID held twice. */
async function readIds(trashFolder: string): Promise<Map<string, Held>> {
  const ids = new Map<string, Held>();
  for (const row of await readTrashRows(nodeFileSystem, trashFolder)) {
    if (row.damaged) continue;
    const { record } = await readTrashEntry(nodeFileSystem, trashFolder, row.id);
    for (const held of record?.ids ?? []) {
      if (record && !ids.has(held.id)) {
        ids.set(held.id, { entry: record, own: held.path === record.path, path: held.path });
      }
    }
  }
  return ids;
}

/**
 * Finds trashed items by ID and keeps each Nest's trashed IDs between calls. A call reads only the
 * names of the Nest's trash entries. It rereads the records when those names changed, as they do
 * on every move to trash, restore, delete and expiry. Its only write then is putting back a stopped
 * delete's item (`readTrashEntry`).
 */
export type TrashedIdIndex = {
  /**
   * The entry holding `id`. With `nestId`, only that Nest's trash is looked in; else every
   * registered Nest's. Null when none has it.
   */
  find(
    homePath: string,
    id: string,
    options?: { nestId?: string | null },
  ): Promise<TrashedById | null>;
};

export function createTrashedIdIndex(): TrashedIdIndex {
  const kept = new Map<string, NestIds>();

  async function idsOf(nest: RegisteredNest): Promise<Map<string, Held>> {
    if ((await trashFolderState(nodeFileSystem, nest.rootPath)) !== "folder") {
      kept.delete(nest.rootPath);
      return new Map();
    }
    const trashFolder = join(nest.rootPath, TRASH_RELATIVE_DIR);
    const names = (await nodeFileSystem.readdir(trashFolder)).sort().join("\n");
    const known = kept.get(nest.rootPath);
    if (known?.names === names) return known.ids;
    const ids = readIds(trashFolder);
    kept.set(nest.rootPath, { names, ids });
    // A failed read isn't kept: the next call reads again.
    ids.catch(() => {
      if (kept.get(nest.rootPath)?.ids === ids) kept.delete(nest.rootPath);
    });
    return ids;
  }

  return {
    async find(homePath, id, { nestId = null } = {}) {
      const nests = await loadRegisteredNests(homePath);
      const own = nests.find((nest) => nest.id === nestId);
      for (const nest of own ? [own] : nests) {
        const held = (await idsOf(nest)).get(id);
        if (held) return { nest, ...held };
      }
      return null;
    },
  };
}

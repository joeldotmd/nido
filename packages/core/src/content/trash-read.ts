import { join, posix, relative, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { TrashRetention } from "../settings/setting-choices.js";
import { isValidUuidv7 } from "../utils/id.js";
import type { InsideTrashed, TrashedMark, TrashListItem } from "./content-contract.js";
import { resolveContentPath } from "./inspect.js";
import { readLines, type LinesRead, type ReadLinesOptions } from "./line-read.js";
import { readContent, type ContentReadResult, type ReadContentOptions } from "./read.js";
import { isPathInside } from "./transfer-path.js";
import { listTrash, listTrashAt, TRASH_DAMAGED_FIX } from "./trash.js";
import {
  entryPaths,
  readTrashEntry,
  trashFolderState,
  TRASH_RELATIVE_DIR,
  type TrashEntryRead,
} from "./trash-state.js";
import { createTrashedIdIndex, type TrashedById, type TrashedIdIndex } from "./trash-id-index.js";
import { trashExpiresAt } from "./trash-text.js";
import { TrashError } from "./trash-types.js";
import { ContentInspectError, type DiscoveryEntry } from "./types.js";

export type { TrashedById, TrashedMark };

type TrashMarks = {
  /** Set when the item read is in the trash. */
  trash?: TrashedMark;
  /** Other items in the trash that came from this path, newest first. Left out when there are none. */
  trashedAtPath?: TrashedMark[];
};

export type ContentReadWithTrash = ContentReadResult & TrashMarks;

export type LinesReadWithTrash = LinesRead & TrashMarks;

/** A trashed item's read options: `readContent`'s, and the time in trash for `expiresAt`. */
export type ReadTrashedOptions = ReadContentOptions & {
  /** The time in trash in force. Without it `expiresAt` is null. */
  retention?: TrashRetention;
};

export type ReadContentOrTrashedOptions = ReadTrashedOptions & {
  /** The Nest whose trash is looked in. */
  nestRoot: string;
};

/** The refusal of a path inside a trashed folder. Both paths start from the same folder. */
export function insideTrashedFolderError(path: string, folder: string): TrashError {
  return new TrashError(
    "inside-trashed-folder",
    `Unable to read \`${path}\`: it's inside \`${folder}\`, which is in the trash.`,
  );
}

export const notInTrash = () =>
  new TrashError("not-in-trash", "Unable to read the item: not found in trash");

const markOf = (row: TrashListItem): TrashedMark => ({
  entryId: row.id,
  path: row.path,
  trashedAt: row.trashedAt,
  expiresAt: row.expiresAt,
});

/** Remap the item and its descendants from entry-relative paths to their original location. */
export function placeAt(name: string, target: string): (path: string) => string {
  return (path) => {
    if (path === name) return target;
    if (path.startsWith(`${name}/`)) return `${target}${path.slice(name.length)}`;
    return path === "." ? posix.dirname(target) : path;
  };
}

function placeEntry(entry: DiscoveryEntry, place: (path: string) => string): DiscoveryEntry {
  const parentPath = entry.parentPath === null ? null : place(entry.parentPath);
  const placed = { ...entry, path: place(entry.path), parentPath };
  return "pagePath" in placed ? { ...placed, pagePath: place(placed.pagePath) } : placed;
}

function placeRead(read: ContentReadResult, place: (path: string) => string): ContentReadResult {
  const moved = {
    path: place(read.node.path),
    parentPath: read.node.parentPath === null ? null : place(read.node.parentPath),
  };
  const children = (entries: DiscoveryEntry[]) => entries.map((entry) => placeEntry(entry, place));
  switch (read.kind) {
    case "page":
      return {
        ...read,
        node: { ...read.node, ...moved, pagePath: place(read.node.pagePath) },
        children: children(read.children),
      };
    case "container":
      return {
        ...read,
        node: { ...read.node, ...moved },
        presentation: { ...read.presentation, children: children(read.presentation.children) },
      };
    case "file":
      return { ...read, node: { ...read.node, ...moved } };
    case "reference":
      return { ...read, node: { ...read.node, ...moved } };
  }
}

/** A trash entry with an item: its record, when it can be read, the item, and its `item/` folder. */
export type OpenedTrashEntry = TrashEntryRead & {
  item: NonNullable<TrashEntryRead["item"]>;
  /** The entry's `item/` folder, which holds only the item. */
  root: string;
};

/**
 * The entry `entryId` of the Nest's trash, or `not-in-trash`; `trash-damaged` when the trash folder
 * isn't a folder. Reads the entry's record and its item's details, never its content. Its only
 * write is putting back a stopped delete's item (`readTrashEntry`).
 */
export async function openTrashEntry(nestRoot: string, entryId: string): Promise<OpenedTrashEntry> {
  const state = await trashFolderState(nodeFileSystem, nestRoot);
  if (state === "missing") throw notInTrash();
  if (state === "damaged") {
    throw new TrashError(
      "trash-damaged",
      `Unable to read the item: this Nest's trash folder is damaged.${TRASH_DAMAGED_FIX}`,
      null,
      { action: "list", path: null },
    );
  }
  if (!isValidUuidv7(entryId)) throw notInTrash();
  const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
  const { record, item } = await readTrashEntry(nodeFileSystem, trashFolder, entryId);
  if (!item) throw notInTrash();
  return { record, item, root: entryPaths(trashFolder, entryId).item };
}

/** Read from the trash entry and use `place` to report paths relative to the caller. */
type ReadTrashed<Read> = (
  root: string,
  name: string,
  place: (path: string) => string,
) => Promise<Read>;

const trashedContent =
  (options: ReadContentOptions): ReadTrashed<ContentReadResult> =>
  async (root, name, place) =>
    placeRead(await readContent(root, name, options), place);

const trashedLines =
  (lines: ReadLinesOptions): ReadTrashed<LinesRead> =>
  async (root, name, place) => {
    const read = await readLines(root, name, lines);
    return { ...read, path: place(read.path) };
  };

/**
 * `at` is the path the answer gives the item, relative to the root the caller asked from. By
 * default that's the path in its record, or its name at the Nest's top folder for a damaged entry.
 */
async function readEntry<Read extends object>(
  nestRoot: string,
  entryId: string,
  at: string | undefined,
  retention: TrashRetention | undefined,
  readItem: ReadTrashed<Read>,
): Promise<Read & TrashMarks> {
  const { record, item, root } = await openTrashEntry(nestRoot, entryId);

  // Rooting the read at the entry's own folder keeps it there: a path can't leave it, a symlink is
  // refused, and `.nido` rules don't hide the item. The record's name and path never find the item.
  let read: Read;
  try {
    const place = placeAt(item.name, at ?? record?.path ?? item.name);
    read = await readItem(root, item.name, place);
  } catch (error) {
    // The entry went between finding it and reading it.
    if (error instanceof ContentInspectError && error.code === "not-found") throw notInTrash();
    throw error;
  }
  const trashedAt = record?.trashedAt ?? null;
  return {
    ...read,
    trash: {
      entryId,
      path: record?.path ?? null,
      trashedAt,
      expiresAt: retention === undefined ? null : trashExpiresAt(trashedAt, retention),
    },
  };
}

/**
 * Reads the trashed item in the entry `entryId`, as `readContent` reads a live one, with its paths
 * where the item was and `trash` set. Takes no lock. Its only write is putting back a stopped
 * delete's item (`readTrashEntry`).
 */
export function readTrashedItem(
  nestRoot: string,
  entryId: string,
  { retention, ...options }: ReadTrashedOptions = {},
): Promise<ContentReadWithTrash> {
  return readEntry(nestRoot, entryId, undefined, retention, trashedContent(options));
}

export function readTrashedLines(
  nestRoot: string,
  entryId: string,
  lines: ReadLinesOptions,
  { retention }: { retention?: TrashRetention } = {},
): Promise<LinesReadWithTrash> {
  return readEntry(nestRoot, entryId, undefined, retention, trashedLines(lines));
}

/** The Nest's trash rows, or none when its trash folder is damaged: a read never fails for it. */
async function trashRows(read: () => Promise<TrashListItem[]>): Promise<TrashListItem[]> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof TrashError && error.code === "trash-damaged") return [];
    throw error;
  }
}

/** The path from the Nest's top, with `/`, or null when it or the read's root isn't in the Nest. */
function nestPathOf(nestRoot: string, rootPath: string, inputPath: string): string | null {
  const { absolutePath } = resolveContentPath(rootPath, inputPath);
  if (!isPathInside(nestRoot, rootPath) || !isPathInside(nestRoot, absolutePath)) return null;
  const path = relative(nestRoot, absolutePath).split(sep).join("/");
  return path === "" ? "." : path;
}

/**
 * `readContent`, and what the trash holds at the path. A live item is always read, with
 * `trashedAtPath` when items trashed from the same path are in the trash. With nothing live, the
 * item trashed last from the path is read, with `trash` set. A path inside a trashed folder is
 * `inside-trashed-folder`, unless something live is at that folder's path again. Only a path inside
 * `nestRoot` looks in the trash, and a damaged trash folder counts as an empty one. Its only write
 * is putting back a stopped delete's item (`readTrashEntry`).
 */
export function readContentOrTrashed(
  rootPath: string,
  inputPath: string,
  options: ReadContentOrTrashedOptions,
): Promise<ContentReadWithTrash> {
  const { nestRoot, retention, ...readOptions } = options;
  return readOrTrashed(
    { rootPath, inputPath, nestRoot, retention },
    () => readContent(rootPath, inputPath, readOptions),
    trashedContent(readOptions),
  );
}

/** Use the same trash lookup as `readContentOrTrashed` for line ranges. */
export function readLinesOrTrashed(
  rootPath: string,
  inputPath: string,
  lines: ReadLinesOptions,
  { nestRoot, retention }: { nestRoot: string; retention?: TrashRetention },
): Promise<LinesReadWithTrash> {
  return readOrTrashed(
    { rootPath, inputPath, nestRoot, retention },
    () => readLines(rootPath, inputPath, lines),
    trashedLines(lines),
  );
}

type TrashLookup = {
  rootPath: string;
  inputPath: string;
  nestRoot: string;
  retention: TrashRetention | undefined;
};

async function readOrTrashed<Read extends object>(
  { rootPath, inputPath, nestRoot, retention }: TrashLookup,
  readLive: () => Promise<Read>,
  readItem: ReadTrashed<Read>,
): Promise<Read & TrashMarks> {
  let live: Read;
  try {
    live = await readLive();
  } catch (error) {
    if (!(error instanceof ContentInspectError && error.code === "not-found")) throw error;
    const path = nestPathOf(nestRoot, rootPath, inputPath);
    if (path === null) throw error;
    const [newest, ...earlier] = await trashRows(() => listTrashAt(nestRoot, path, { retention }));
    if (!newest) {
      const folders = (await trashRows(() => listTrash(nestRoot)))
        .map((row) => row.path ?? row.name)
        .filter((rowPath) => path.startsWith(`${rowPath}/`));
      for (const folder of folders) {
        // A folder made again at a trashed folder's path is live: the path is only missing.
        if (!(await nodeFileSystem.stat(join(nestRoot, folder)))) {
          const fromRoot = relative(rootPath, join(nestRoot, folder)).split(sep).join("/");
          throw insideTrashedFolderError(inputPath, fromRoot);
        }
      }
      throw error;
    }
    let trashed: Read & TrashMarks;
    try {
      const at = resolveContentPath(rootPath, inputPath).relativePath;
      trashed = await readEntry(nestRoot, newest.id, at, retention, readItem);
    } catch (readError) {
      // The entry left the trash after it was listed: nothing is at the path now.
      if (readError instanceof TrashError && readError.code === "not-in-trash") throw error;
      throw readError;
    }
    return earlier.length > 0 ? { ...trashed, trashedAtPath: earlier.map(markOf) } : trashed;
  }

  const path = nestPathOf(nestRoot, rootPath, inputPath);
  if (path === null) return live;
  const rows = await trashRows(() => listTrashAt(nestRoot, path, { retention }));
  return rows.length > 0 ? { ...live, trashedAtPath: rows.map(markOf) } : live;
}

/**
 * Looks through the trash records of every registered Nest for an entry holding `id`, newest
 * entry first in each Nest. Null when none has it. Reads the records, never the items. Its only
 * write is putting back a stopped delete's item (`readTrashEntry`).
 */
export function findTrashedById(homePath: string, id: string): Promise<TrashedById | null> {
  return createTrashedIdIndex().find(homePath, id);
}

/** What the trash holds for an item that's gone: the item itself, or a folder it was in. */
export type TrashedFor = { trash: TrashedMark } | { insideTrashed: InsideTrashed };

/**
 * What the trash holds for the path, where nothing is now: the item trashed last from it, else the
 * trashed folder it was inside, unless something is at that folder's path again. Null when the
 * trash has neither, or its folder is damaged. Its only write is putting back a stopped delete's
 * item (`readTrashEntry`).
 */
export async function findTrashedAtPath(
  nestRoot: string,
  path: string,
): Promise<TrashedFor | null> {
  return trashedAtPathAmong(nestRoot, await readTrashForPaths(nestRoot), path);
}

/** The Nest's trash, to find what it holds for many paths in one read with `trashedAtPathAmong`. */
export function readTrashForPaths(nestRoot: string): Promise<TrashListItem[]> {
  return trashRows(() => listTrash(nestRoot));
}

/** `findTrashedAtPath`, among rows already read. */
export async function trashedAtPathAmong(
  nestRoot: string,
  rows: readonly TrashListItem[],
  path: string,
): Promise<TrashedFor | null> {
  const newest = rows.find((row) => (row.path ?? row.name) === path);
  if (newest) return { trash: markOf(newest) };
  for (const row of rows) {
    const folder = row.path ?? row.name;
    if (path.startsWith(`${folder}/`) && !(await nodeFileSystem.stat(join(nestRoot, folder)))) {
      return { insideTrashed: { entryId: row.id, path: folder } };
    }
  }
  return null;
}

/**
 * Supply `nestId` to limit the search and reuse `index` across calls to avoid rereading unchanged
 * records.
 */
export async function findTrashedForId(
  homePath: string,
  id: string,
  {
    nestId = null,
    index = createTrashedIdIndex(),
  }: { nestId?: string | null; index?: TrashedIdIndex } = {},
): Promise<(TrashedFor & { nestId: string }) | null> {
  const found = await index.find(homePath, id, { nestId });
  if (!found) return null;
  return { nestId: found.nest.id, ...trashedForEntry(found) };
}

/** What an entry found by ID says: the item itself, or the folder it was in. */
export function trashedForEntry({ entry, own }: Pick<TrashedById, "entry" | "own">): TrashedFor {
  const { id: entryId, path, trashedAt } = entry;
  return own
    ? { trash: { entryId, path, trashedAt, expiresAt: null } }
    : { insideTrashed: { entryId, path } };
}

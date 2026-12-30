import { join, posix, sep } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import type { ItemListing, ItemSummary } from "./content-contract.js";
import type { GitRepositoryService } from "./git-repository.js";
import type { IdMap } from "./id-map.js";
import { findItemByPath } from "./item-lookup.js";
import { resolveLink } from "./link-resolution.js";
import { listItems, type ListItemsOptions } from "./listing.js";
import type { ReadPageDocumentOptions } from "./page-document.js";
import type { MarkdownSourceParser } from "./markdown/markdown-parser.js";
import { notInTrash, openTrashEntry, placeAt } from "./trash-read.js";

/** Where reads of a trashed item, or of something inside it, go. */
export type TrashedReadRoot = {
  /** The entry's `item/` folder: the root every read starts from, so none can leave it. */
  root: string;
  /** The path asked for, inside `root`. */
  path: string;
  /** Where the item was: its record's path, or its name at the Nest's top for a damaged entry. */
  itemPath: string;
  /** Moves a path inside `root` back to where it was. */
  place(path: string): string;
  /** The ID the entry's record keeps for what was at `path` (where it was), else null. */
  idAt(path: string): string | null;
};

/**
 * The root and path that read `path` from the entry `entryId`. `path` is where it was: the trashed
 * item's path or one under it. Any other path, a `..` that leaves the item, or an entry that's
 * gone is `not-in-trash`; a damaged trash folder is `trash-damaged`. Opens the entry as
 * `openTrashEntry` does, without reading the item's content.
 */
export async function trashedReadRoot(
  nestRoot: string,
  entryId: string,
  path: string,
): Promise<TrashedReadRoot> {
  const { record, item, root } = await openTrashEntry(nestRoot, entryId);
  const itemPath = record?.path ?? item.name;
  const asked = posix.normalize(path);
  const inside =
    asked === itemPath
      ? item.name
      : asked.startsWith(`${itemPath}/`)
        ? `${item.name}${asked.slice(itemPath.length)}`
        : null;
  if (inside === null) throw notInTrash();
  const ids = new Map(record?.ids.map((held) => [held.path, held.id]));
  return {
    root,
    path: inside,
    itemPath,
    place: placeAt(item.name, itemPath),
    idAt: (at) => ids.get(at) ?? null,
  };
}

/** A summary read from an entry, with its path where it was and the ID its record keeps. */
function placeSummary(summary: ItemSummary, read: TrashedReadRoot): ItemSummary {
  const path = read.place(summary.path);
  return { ...summary, path, id: read.idAt(path) ?? summary.id };
}

/** No Git repository: the trash's own `.gitignore` never hides or dims what's in an entry. */
const noGit: GitRepositoryService = {
  findRepositoryRoot: async () => null,
  ignoredPathSnapshot: async () => new Set(),
  ignoredPathsWithoutRepository: async () => new Set(),
  canonicalPath: async (path) => path,
};

/** `findItemByPath` for the trashed item, or something under it, at `path` where it was. */
export async function findTrashedItemByPath(
  nestRoot: string,
  entryId: string,
  path: string,
): Promise<ItemSummary> {
  const read = await trashedReadRoot(nestRoot, entryId, path);
  return placeSummary(await findItemByPath(read.root, read.path), read);
}

/** Pass the folder's path where it was. Git-ignored items are listed like any others. */
export async function listTrashedItems(
  nestRoot: string,
  entryId: string,
  path: string,
  options: Pick<ListItemsOptions, "hidden" | "sortOrder"> = {},
): Promise<ItemListing> {
  const read = await trashedReadRoot(nestRoot, entryId, path);
  const base = posix.dirname(read.itemPath);
  const hidden = options.hidden && {
    ...options.hidden,
    hideGitIgnored: false,
    ...(base === "." ? {} : { base }),
  };
  const listing = await listItems(read.root, read.path, {
    sortOrder: options.sortOrder,
    git: noGit,
    ...(hidden ? { hidden } : {}),
  });
  return {
    ...listing,
    parent: placeSummary(listing.parent, read),
    items: listing.items.map((item) => placeSummary(item, read)),
  };
}

/**
 * The Nest with the trashed item back where it was, for resolving a Page's links. Folders above
 * that place answer as folders even when they're gone. A symlink in the entry stays a symlink,
 * which a link never follows.
 */
function placedFileSystem(
  nestRoot: string,
  read: TrashedReadRoot,
): Pick<FileSystem, "stat" | "readText"> {
  const placeAbsolute = join(nestRoot, read.itemPath);
  const itemAbsolute = join(read.root, read.path.split("/")[0]!);
  const inEntry = (path: string) =>
    path === placeAbsolute
      ? itemAbsolute
      : path.startsWith(`${placeAbsolute}${sep}`)
        ? `${itemAbsolute}${path.slice(placeAbsolute.length)}`
        : null;
  return {
    async stat(path) {
      const moved = inEntry(path);
      if (moved !== null) return nodeFileSystem.stat(moved);
      const live = await nodeFileSystem.stat(path);
      if (live === null && placeAbsolute.startsWith(`${path}${sep}`)) return { kind: "directory" };
      return live;
    },
    readText: (path) => nodeFileSystem.readText(inEntry(path) ?? path),
  };
}

export type TrashedPageRead = {
  /** The root and path that `readPageDocument`, `readPageDocumentUnless` or `readPageLinks` take. */
  root: string;
  path: string;
  /** Resolves the Page's links as if it were where it was. */
  options: ReadPageDocumentOptions;
};

/**
 * How to read a trashed Page, given the path where it was. Links into the trashed item resolve in
 * the entry, and all others in the Nest as it is now. Nothing here makes the document read-only:
 * the caller sets `writable` to false.
 */
export async function trashedPageRead(
  nestRoot: string,
  entryId: string,
  path: string,
  options: { parser: MarkdownSourceParser; nestId: string; idMap(): Promise<IdMap> },
): Promise<TrashedPageRead> {
  const read = await trashedReadRoot(nestRoot, entryId, path);
  const fs = placedFileSystem(nestRoot, read);
  return {
    root: read.root,
    path: read.path,
    options: {
      parser: options.parser,
      resolveLink: async (pagePath, link) =>
        resolveLink(nestRoot, read.place(pagePath), link, {
          nestId: options.nestId,
          idMap: await options.idMap(),
          fs,
        }),
    },
  };
}

/** Clear saved undo text before permanently deleting a page involved in a block move. */

import { lstat, readdir, rm } from "node:fs/promises";
import { basename, join, posix, sep } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { isNidoTempName } from "../../filesystem/nest-exclusions.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { isValidUuidv7 } from "../../utils/id.js";
import { readNidoPageMetadata } from "../page-metadata.js";
import { finishUndosNeeding } from "../undo/undo.js";
import {
  blockMoveTextsFolder,
  clearBlockMoveTexts,
  deleteBlockMoveTexts,
  madeAt,
  readBlockMoveTexts,
  type ChangedPage,
} from "./block-move-texts.js";
import { itemPathOf } from "./other-pages.js";

/** An item about to be deleted for good. */
export type DeletedItem = {
  /** Where the item is now: in the Nest or in its trash. */
  absolutePath: string;
  /** Its path in the Nest, or null for a trash entry whose record is damaged. */
  path: string | null;
  /**
   * When the item left its original path, or null if it's still there. Ignore moves made after
   * another page took that path.
   */
  leftAt: Date | null;
};

type DeletedPage = { path: string | null; id: string | null };

const MARKDOWN_EXTENSION = /\.md$/iu;

const idIn = (text: string) => {
  try {
    return readNidoPageMetadata(text)?.id ?? null;
  } catch {
    return null;
  }
};

/**
 * Return null if the path is missing or a path component isn't a directory. Rethrow other errors.
 */
function missing(error: unknown): null {
  if (["ENOENT", "ENOTDIR"].includes(fileErrorCode(error) ?? "")) return null;
  throw error;
}

/** The pages in an item, at any depth. Symlinks aren't followed. */
async function pagesIn(absolutePath: string, path: string | null): Promise<DeletedPage[]> {
  const children = await readdir(absolutePath, { withFileTypes: true }).catch(missing);
  if (children === null) {
    if (!MARKDOWN_EXTENSION.test(basename(absolutePath))) return [];
    const text = await readRegularFile(absolutePath).catch(() => "");
    return [{ path: path && itemPathOf(path), id: idIn(text) }];
  }
  const pages: DeletedPage[] = [];
  for (const child of children) {
    if (!child.isDirectory() && !(child.isFile() && MARKDOWN_EXTENSION.test(child.name))) continue;
    const childPath = path === null ? null : posix.join(path, child.name);
    pages.push(...(await pagesIn(join(absolutePath, child.name), childPath)));
  }
  return pages;
}

/**
 * If the original page still exists at `path` outside the item being deleted, the matching ID
 * belongs to a copy.
 */
async function staysAt(nestRoot: string, path: string, id: string, item: DeletedItem) {
  const at = join(nestRoot, ...path.split("/"));
  const isInItem = (file: string) =>
    file === item.absolutePath || file.startsWith(`${item.absolutePath}${sep}`);
  for (const file of [at, join(at, "page.md")]) {
    if (isInItem(file)) continue;
    const text = await readRegularFile(file).catch(() => null);
    if (text !== null && idIn(text) === id) return true;
  }
  return false;
}

/** A page a move changed or created, without its text. */
export type MovedPage = {
  path: string;
  role: ChangedPage["role"] | "created";
  id: string | null;
};

/**
 * The pages each saved undo file has text of, by move ID. Pass the same map when deleting several
 * items, so each file is read once.
 */
export type KnownMoves = Map<string, readonly MovedPage[]>;

/**
 * Read the undo files that `known` doesn't have yet, and return the IDs of all that are there.
 * Remove temporary files and files that can't be read: both can still contain page text.
 */
async function readMoves(nestRoot: string, known: KnownMoves): Promise<string[]> {
  const folder = blockMoveTextsFolder(nestRoot);
  const names = (await readdir(folder).catch(missing)) ?? [];
  for (const name of names.filter((each) => isNidoTempName(each))) {
    await rm(join(folder, name), { force: true });
  }
  const moves = names.map((name) => basename(name, ".json")).filter((id) => isValidUuidv7(id));
  for (const move of moves) {
    if (known.has(move)) continue;
    const texts = await readBlockMoveTexts(nestRoot, move);
    if (texts === null) await deleteBlockMoveTexts(nestRoot, move);
    const changed = (texts?.pages ?? []).map(({ path, role, before, after }) => ({
      path,
      role,
      id: idIn(after) ?? idIn(before),
    }));
    const created = (texts?.created ?? []).map((page): MovedPage => ({ ...page, role: "created" }));
    known.set(move, [...changed, ...created]);
  }
  return moves;
}

/**
 * Clear undo text for each move that changed a page inside `item`. Match by ID across renames. If
 * either ID is missing, compare paths and ignore moves made after the item left that path.
 *
 * If a stopped undo still needs the text, try to finish it first, so the blocks don't stay in two
 * pages. Don't finish it if the blocks would go back to a page inside `item`: the other page keeps
 * them. The text is cleared in every case.
 */
export async function forgetDeletedPages(
  nestRoot: string,
  item: DeletedItem,
  known: KnownMoves = new Map(),
): Promise<void> {
  const hasText = (move: string) => (known.get(move)?.length ?? 0) > 0;
  if (!(await readMoves(nestRoot, known)).some(hasText)) return;

  // Deleting a symlink leaves its target.
  if ((await lstat(item.absolutePath).catch(missing))?.isSymbolicLink()) return;
  const deleted = await pagesIn(item.absolutePath, item.path);
  if (deleted.length === 0) return;
  const isDeleted = async ({ path, id }: MovedPage, move: string) => {
    if (id !== null && deleted.some((page) => page.id === id)) {
      return !(await staysAt(nestRoot, path, id, item));
    }
    return (
      (item.leftAt === null || madeAt(move) <= item.leftAt.getTime()) &&
      deleted.some((page) => page.path === path && (page.id === null || id === null))
    );
  };
  /** The deleted pages of each move to clear. */
  const toClear = async () => {
    const found = new Map<string, MovedPage[]>();
    for (const move of (await readMoves(nestRoot, known)).filter(hasText)) {
      const pages: MovedPage[] = [];
      for (const page of known.get(move) ?? []) {
        if (await isDeleted(page, move)) pages.push(page);
      }
      if (pages.length > 0) found.set(move, pages);
    }
    return found;
  };
  let moves = await toClear();
  if (moves.size === 0) return;
  // An undo that finishes can save text of its own.
  if (await finishUndosNeeding(nestRoot, moves)) moves = await toClear();
  for (const [move, [first]] of moves) {
    if (first === undefined) continue;
    await clearBlockMoveTexts(nestRoot, move, first.path);
    known.set(move, []);
  }
}

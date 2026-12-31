/**
 * Store page text outside `.nido/audit/` in files that Git ignores and only the owner can read.
 * Clear the text before permanent deletion. Otherwise, remove it after seven days unless an
 * unfinished undo still needs it.
 */

import { readdir, rm } from "node:fs/promises";
import { join, posix } from "node:path";
import { z } from "zod";
import { writeTextAtomic } from "../../filesystem/atomic-write.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { createId, isValidUuidv7 } from "../../utils/id.js";
import { ensureUntrackedDirectory } from "../catalog-state.js";
import { UNDO_TRANSACTIONS_RELATIVE_DIR } from "../undo/undo-types.js";

export const BLOCK_MOVE_TEXTS_RELATIVE_DIR = posix.join(".nido", "undo", "block-moves");

/** How long a block move can be undone. */
export const BLOCK_MOVE_TEXTS_DAYS = 7;

const ChangedPageSchema = z.object({
  path: z.string().min(1),
  /**
   * The source lost the blocks, the target received them, and a link page had only its links
   * updated.
   */
  role: z.enum(["source", "target", "link"]),
  before: z.string(),
  after: z.string(),
});
/** One page a move changed, with its whole text before and after. */
export type ChangedPage = z.infer<typeof ChangedPageSchema>;

const TextsSchema = z.object({
  schema: z.literal("nido.block-move-texts.v1"),
  pages: z.array(ChangedPageSchema),
  /** The new pages that hold the moved blocks. */
  created: z.array(z.object({ path: z.string().min(1), id: z.string().nullable() })).default([]),
  /** The recorded path of the page that triggered cleanup. */
  deletedPage: z.string().min(1).nullable().default(null),
});
type Texts = z.infer<typeof TextsSchema>;

export const blockMoveTextsFolder = (nestRoot: string) =>
  join(nestRoot, ...BLOCK_MOVE_TEXTS_RELATIVE_DIR.split("/"));

/** Saves the texts and gives the ID the move's record gets. Expired texts are deleted too. */
export async function writeBlockMoveTexts(
  nestRoot: string,
  pages: ChangedPage[],
  now: Date,
  created: Texts["created"] = [],
): Promise<string> {
  const id = createId();
  await saveTexts(nestRoot, id, {
    schema: "nido.block-move-texts.v1",
    pages,
    created,
    deletedPage: null,
  });
  await deleteExpiredBlockMoveTexts(nestRoot, now).catch(() => undefined);
  return id;
}

async function saveTexts(nestRoot: string, id: string, texts: Texts): Promise<void> {
  const folder = await ensureUntrackedDirectory(
    nodeFileSystem,
    nestRoot,
    BLOCK_MOVE_TEXTS_RELATIVE_DIR,
  );
  await writeTextAtomic(nodeFileSystem, join(folder, `${id}.json`), `${JSON.stringify(texts)}\n`, {
    tempMode: 0o600,
  });
}

/** Replace all saved text for the move with the affected page's recorded path. */
export const clearBlockMoveTexts = (nestRoot: string, id: string, deletedPage: string) =>
  saveTexts(nestRoot, id, {
    schema: "nido.block-move-texts.v1",
    pages: [],
    created: [],
    deletedPage,
  });

/** The texts of the move with this ID, or null when they're gone or can't be read. */
export async function readBlockMoveTexts(nestRoot: string, id: string): Promise<Texts | null> {
  if (!isValidUuidv7(id)) return null;
  try {
    const json: unknown = JSON.parse(
      await readRegularFile(join(blockMoveTextsFolder(nestRoot), `${id}.json`)),
    );
    return TextsSchema.parse(json);
  } catch {
    return null;
  }
}

export const deleteBlockMoveTexts = (nestRoot: string, id: string) =>
  rm(join(blockMoveTextsFolder(nestRoot), `${id}.json`), { force: true });

/** When a UUIDv7 was made. Unlike a file's time, copying the Nest doesn't change it. */
export const madeAt = (id: string) => Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);

/** Deletes texts older than a week, except those an unfinished undo still needs. */
export async function deleteExpiredBlockMoveTexts(nestRoot: string, now: Date): Promise<void> {
  const names = await readdir(blockMoveTextsFolder(nestRoot)).catch(() => []);
  const oldest = now.getTime() - BLOCK_MOVE_TEXTS_DAYS * 24 * 60 * 60 * 1000;
  const expired = names
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .filter((id) => isValidUuidv7(id) && madeAt(id) < oldest);
  if (expired.length === 0) return;
  const undos = join(nestRoot, ...UNDO_TRANSACTIONS_RELATIVE_DIR.split("/"));
  const unfinished = await Promise.all(
    (await readdir(undos).catch(() => [])).map((name) =>
      readRegularFile(join(undos, name)).catch(() => ""),
    ),
  );
  for (const id of expired) {
    if (!unfinished.some((journal) => journal.includes(id)))
      await deleteBlockMoveTexts(nestRoot, id);
  }
}

import type { Database } from "bun:sqlite";
import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { isStampTrusted } from "../../filesystem/stamp-trust.js";
import { loadRegisteredNests, type RegisteredNest } from "../catalog-home.js";
import { readInOrder } from "../entry-reads.js";
import { openNestFile } from "../file-bytes.js";
import { readSearchedFile } from "../text-search-read.js";
import { nestAccess } from "./access.js";
import {
  indexableFiles,
  WORD_INDEX_LIMITS,
  type IndexableFile,
  type WordIndexLimits,
} from "./indexable-files.js";
import {
  isBusyIndexError,
  isDamagedIndexError,
  makeWordIndex,
  openCurrentWordIndex,
} from "./open.js";
import {
  ensureWordIndexFolder,
  removeOldWordIndexes,
  removeWordIndex,
  wordIndexPath,
} from "./place.js";
import { WordIndexWriter, type ReadFile } from "./writer.js";

/** Small batches limit memory use and the work lost on interruption. */
const BATCH_BYTES = 2_000_000;
const BATCH_FILES = 500;

const LEAST_FREE_BYTES = 1_000_000_000;

/** Require extra space for a new index to avoid repeatedly deleting and rebuilding it. */
const LEAST_FREE_BYTES_FOR_NEW = 2_000_000_000;

/** Start cleanup early enough to remove deleted words within a day. */
const CLEAN_AFTER_MS = 12 * 60 * 60_000;

export type WordIndexUpdate =
  /** Unreadable files and files changed in the last 2s can still be pending. */
  | "current"
  /** Exceeding either limit removes any existing index for the Nest. */
  | "too-large"
  | "disk-full"
  | "busy"
  | "unsupported";

export type WordIndexUpdateOptions = {
  now?: () => number;
  limits?: WordIndexLimits;
  freeBytes?: (folder: string) => Promise<number>;
};

async function freeBytesAt(folder: string): Promise<number> {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
}

/** Each batch commits separately so the next update can resume after an interruption. */
export async function updateWordIndex(
  homePath: string,
  { id, rootPath }: Pick<RegisteredNest, "id" | "rootPath">,
  options: WordIndexUpdateOptions = {},
): Promise<WordIndexUpdate> {
  const { now = Date.now, limits = WORD_INDEX_LIMITS, freeBytes = freeBytesAt } = options;
  const path = wordIndexPath(homePath, id);
  const access = await nestAccess(rootPath);
  const files = await indexableFiles(rootPath, { ...access, limits });
  if (!files) {
    await removeWordIndex(path);
    return "too-large";
  }
  await ensureWordIndexFolder(homePath);
  const hasRoom = async (least = LEAST_FREE_BYTES) => (await freeBytes(dirname(path))) >= least;

  let db: Database | null = null;
  try {
    db = await openCurrentWordIndex(path, access);
    if (!db) {
      if (!(await hasRoom(LEAST_FREE_BYTES_FOR_NEW))) return "disk-full";
      db = await makeWordIndex(path, access);
    }
    if (!db) return "unsupported";
    const writer = new WordIndexWriter(db, now);
    const { gone, changed, hasOldWords } = writer.compare(files);
    if (!(await hasRoom())) {
      if (hasOldWords || writer.oldWordsAge() > 0) {
        // Low disk space must never leave deleted or restricted text in the index.
        db.close();
        db = null;
        await removeWordIndex(path);
      }
      return "disk-full";
    }
    writer.remove(gone);
    for (const batch of batches(changed)) {
      if (!(await hasRoom())) return "disk-full";
      writer.put(await readFiles(rootPath, batch, now));
    }
    writer.listWords();
    if (writer.oldWordsAge() >= CLEAN_AFTER_MS) {
      if (!(await hasRoom())) return "disk-full";
      writer.clean();
    }
    writer.emptyLog();
    return "current";
  } catch (error) {
    if (isBusyIndexError(error)) return "busy";
    if (isDamagedIndexError(error)) {
      db?.close();
      db = null;
      await removeWordIndex(path);
    }
    throw error;
  } finally {
    db?.close();
  }
}

function* batches(files: readonly IndexableFile[]): Generator<IndexableFile[]> {
  let batch: IndexableFile[] = [];
  let bytes = 0;
  for (const file of files) {
    batch.push(file);
    bytes += file.size;
    if (bytes < BATCH_BYTES && batch.length < BATCH_FILES) continue;
    yield batch;
    batch = [];
    bytes = 0;
  }
  if (batch.length > 0) yield batch;
}

/** Two writes within 2s can share a stamp. Leave recent files for the next update. */
async function readFiles(
  rootPath: string,
  batch: readonly IndexableFile[],
  now: () => number,
): Promise<ReadFile[]> {
  const read = await readInOrder(rootPath, batch, async ({ path, stamp, mtimeMs }) => {
    if (!isStampTrusted(mtimeMs, now())) return null;
    const file = await readSearchedFile(rootPath, path, { open: openNestFile });
    if (file.kind === "text") return { path, stamp, text: file.text };
    return file.kind === "not-text" ? { path, stamp, text: null } : null;
  });
  return read.filter((file) => file !== null);
}

export type NestWordIndexUpdate = {
  nest: RegisteredNest;
  result: WordIndexUpdate | { error: unknown };
};

/** Only update the requested Nests. Check for obsolete indexes across the whole Home. */
export async function* updateWordIndexes(
  homePath: string,
  nestIds: ReadonlySet<string>,
): AsyncGenerator<NestWordIndexUpdate, void> {
  const nests = await loadRegisteredNests(homePath);
  await removeOldWordIndexes(homePath, new Set(nests.map(({ id }) => id)));
  for (const nest of nests) {
    if (!nestIds.has(nest.id)) continue;
    const result = await updateWordIndex(homePath, nest).catch((error: unknown) => ({ error }));
    yield { nest, result };
  }
}

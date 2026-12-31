import type { Database } from "bun:sqlite";
import { statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isStampTrusted } from "../../filesystem/stamp-trust.js";
import { listRoots } from "../../nests/roots.js";
import { loadRegisteredNests } from "../catalog-home.js";
import { readInOrder } from "../entry-reads.js";
import { openNestFile } from "../file-bytes.js";
import { canonicalGitPath } from "../git-repository.js";
import { readSearchedFile } from "../text-search-read.js";
import { isPathInside } from "../transfer-path.js";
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
  isRepositoryIndexId,
  removeOldWordIndexes,
  removeWordIndex,
  repositoryIndexId,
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
  /** The update removes the index if the file count or text size exceeds its limit. */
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

export type WordIndexSource = {
  /** The Nest ID or the repository ID from `repositoryIndexId`. */
  id: string;
  rootPath: string;
  /** Only Markdown files in Nests get separate fields for titles and properties. */
  inNest: boolean;
};

/** Each batch commits separately so the next update can resume after an interruption. */
export async function updateWordIndex(
  homePath: string,
  { id, rootPath, inNest }: WordIndexSource,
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
    const writer = new WordIndexWriter(db, { now, inNest });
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
  const read = await readInOrder(rootPath, batch, async ({ path, stamp, mtimeMs, isMedia }) => {
    if (!isStampTrusted(mtimeMs, now())) return null;
    const file = await readSearchedFile(rootPath, path, { open: openNestFile });
    // Word search skips media. If a media file contains text, plain text search reads it directly.
    if (file.kind === "text") return { path, stamp, text: file.text, readDirectly: isMedia };
    return file.kind === "not-text" ? { path, stamp, text: null } : null;
  });
  return read.filter((file) => file !== null);
}

export type WordIndexUpdateResult = {
  kind: "nest" | "repository";
  name: string;
  result: WordIndexUpdate | { error: unknown };
};

/** Skip worktrees because they share most files with the main repository. */
async function repositoriesIn(homePath: string) {
  const repos = join(homePath, "repos");
  const roots = await listRoots(homePath, repos);
  const inRepos = roots.filter(
    ({ kind, path }) => kind === "repository" && isPathInside(repos, path),
  );
  return Promise.all(
    inRepos.map(async ({ name, path }) => {
      // Resolve `repos` first if it's a symlink. We can't list files through a symlink.
      const rootPath = await canonicalGitPath(path);
      const source = { id: await repositoryIndexId(rootPath), rootPath, inNest: false };
      return { kind: "repository" as const, name, source };
    }),
  );
}

/**
 * Update the requested Nests first, then all eligible repositories if requested.
 * Clean up obsolete Nest indexes across the Home. Only a full repository list tells us
 * which repositories are gone.
 */
export async function* updateWordIndexes(
  homePath: string,
  { nestIds, repositories }: { nestIds: ReadonlySet<string>; repositories: boolean },
): AsyncGenerator<WordIndexUpdateResult, void> {
  const nests = (await loadRegisteredNests(homePath)).map(({ id, slug, rootPath }) => ({
    kind: "nest" as const,
    name: slug,
    source: { id, rootPath, inNest: true },
  }));
  const listed = repositories ? await repositoriesIn(homePath) : null;
  const inUse = new Set([...nests, ...(listed ?? [])].map(({ source }) => source.id));
  await removeOldWordIndexes(
    homePath,
    (id) => inUse.has(id) || (listed === null && isRepositoryIndexId(id)),
  );
  const wanted = nests.filter(({ source }) => nestIds.has(source.id));
  for (const { kind, name, source } of [...wanted, ...(listed ?? [])]) {
    const result = await updateWordIndex(homePath, source).catch((error: unknown) => ({ error }));
    yield { kind, name, result };
  }
}

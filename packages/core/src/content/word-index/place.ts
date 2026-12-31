import { createHash } from "node:crypto";
import { readdir, rm, rmdir, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { join, posix } from "node:path";
import { fileErrorCode, isMissingPathError } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { ensureManagedDirectory, ensureUntrackedDirectory } from "../catalog-state.js";
import { canonicalGitPath } from "../git-repository.js";
import { WORD_INDEX_VERSION } from "./schema.js";

const SEARCH_RELATIVE_DIR = posix.join(".nido", "search");

/** The empty suffix names the database itself. */
export const WORD_INDEX_FILE_ENDINGS = ["", "-wal", "-shm"] as const;

const INDEX_FILE =
  /^([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|repo-[\da-f]{32})\.v(\d+)\.sqlite(?:-wal|-shm|-journal)?$/iu;

const REPOSITORY_PREFIX = "repo-";

const COMPUTER_FOLDER = /^[\da-f]{12}$/u;

/** Unlike `computerMark`, this per-computer key survives restarts. */
function computerFolder(): string {
  return createHash("sha256")
    .update(`${process.platform}\0${hostname()}`)
    .digest("hex")
    .slice(0, 12);
}

const relativeFolder = () => posix.join(SEARCH_RELATIVE_DIR, computerFolder());

/** Repositories have no stable ID. Moving one changes the path hash and gives it a new index. */
export async function repositoryIndexId(rootPath: string): Promise<string> {
  const path = await canonicalGitPath(rootPath);
  return `${REPOSITORY_PREFIX}${createHash("sha256").update(path).digest("hex").slice(0, 32)}`;
}

export const isRepositoryIndexId = (id: string) => id.startsWith(REPOSITORY_PREFIX);

/** Use the Nest ID or the ID returned by `repositoryIndexId`. */
export function wordIndexPath(homePath: string, id: string): string {
  return join(homePath, relativeFolder(), `${id}.v${WORD_INDEX_VERSION}.sqlite`);
}

export async function ensureWordIndexFolder(homePath: string): Promise<void> {
  await ensureUntrackedDirectory(nodeFileSystem, homePath, SEARCH_RELATIVE_DIR);
  await ensureManagedDirectory(nodeFileSystem, homePath, relativeFolder());
}

export async function removeWordIndex(path: string): Promise<void> {
  // Remove the database first so new readers can't open it without its companion files.
  for (const ending of WORD_INDEX_FILE_ENDINGS) await rm(`${path}${ending}`, { force: true });
}

/** A computer that reconnects after a week can rebuild its indexes. */
const UNUSED_AFTER_MS = 7 * 24 * 60 * 60_000;

/**
 * Keep newer local versions in case another copy still uses them. A host name change leaves
 * the old folder behind, so expire other computers' indexes after a week without updates.
 */
export async function removeOldWordIndexes(
  homePath: string,
  isInUse: (id: string) => boolean,
  now = Date.now(),
): Promise<void> {
  const search = join(homePath, SEARCH_RELATIVE_DIR);
  for (const computer of await namesIn(search)) {
    if (!COMPUTER_FOLDER.test(computer)) continue;
    const folder = join(search, computer);
    if (computer !== computerFolder()) {
      await removeUnusedFolder(folder, now).catch((error: unknown) => {
        // Another account may own this folder. Keep updating local indexes if cleanup fails.
        if (fileErrorCode(error) === undefined) throw error;
      });
      continue;
    }
    const names = await indexFilesIn(folder);
    for (const name of names) {
      const [, id = "", version] = INDEX_FILE.exec(name) ?? [];
      if (isInUse(id) && Number(version) >= WORD_INDEX_VERSION) continue;
      await rm(join(folder, name), { force: true });
    }
  }
}

async function removeUnusedFolder(folder: string, now: number): Promise<void> {
  const names = await indexFilesIn(folder);
  const times = await Promise.all(names.map((name) => stat(join(folder, name))));
  if (times.some(({ mtimeMs }) => now - mtimeMs < UNUSED_AFTER_MS)) return;
  for (const name of names) await rm(join(folder, name), { force: true });
  // rmdir leaves the folder intact if it still contains other files.
  await rmdir(folder);
}

const indexFilesIn = async (folder: string) =>
  (await namesIn(folder)).filter((name) => INDEX_FILE.test(name));

async function namesIn(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (isMissingPathError(error)) return [];
    throw error;
  }
}

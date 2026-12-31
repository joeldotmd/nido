import { join, posix } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { readInOrder } from "../entry-reads.js";
import { walkFiles } from "../file-walk.js";
import type { HiddenRules } from "../hidden-rules.js";
import { mediaInfoFor } from "../media-types.js";
import { detailsRevision } from "../page-head-cache.js";
import { MAX_SEARCHED_BYTES } from "../text-search-read.js";
import type { NestAccess } from "./access.js";

export type WordIndexLimits = { files: number; bytes: number };

export const WORD_INDEX_LIMITS: WordIndexLimits = { files: 50_000, bytes: 500_000_000 };

const HIDDEN: HiddenRules = {
  hideDotfiles: true,
  hideGitIgnored: true,
  patterns: [],
  showHidden: false,
};

export type IndexableFile = {
  path: string;
  stamp: string;
  /** Media count as zero bytes toward the index limit. We check the start for binary data. */
  size: number;
  mtimeMs?: number;
  /** For media, the index can rule out a match only if the file is binary. */
  isMedia: boolean;
};

/** Every reader of a shared index must be able to open the file and enter its parent folders. */
export async function indexableFiles(
  rootPath: string,
  { isOpenToReaders, limits }: Pick<NestAccess, "isOpenToReaders"> & { limits: WordIndexLimits },
): Promise<IndexableFile[] | null> {
  const walk = await walkFiles(rootPath, ".", { hidden: HIDDEN });
  if (walk.stopped) return null;
  const wanted = walk.entries.filter(
    ({ kind, path }) => kind === "file" || (kind === "directory" && isOpenToReaders !== null),
  );
  const isText = (path: string) => mediaInfoFor(posix.basename(path)).text;
  const texts = wanted.filter(({ kind, path }) => kind === "file" && isText(path));
  if (texts.length > limits.files) return null;
  const details = await readInOrder(rootPath, wanted, async ({ path }) => {
    const absolutePath = join(rootPath, path);
    const found = await nodeFileSystem.describe(absolutePath).catch(() => null);
    if (!found || !isOpenToReaders) return found;
    return (await isOpenToReaders(absolutePath, found)) ? found : null;
  });

  const files: IndexableFile[] = [];
  const closed = new Set<string>();
  let bytes = 0;
  // Parents come first, so a closed folder also excludes its descendants.
  for (const [index, { path, kind }] of wanted.entries()) {
    const found = details[index];
    if (!found || closed.has(posix.dirname(path))) {
      if (kind === "directory") closed.add(path);
      continue;
    }
    if (kind !== "file" || found.size === undefined) continue;
    const isMedia = !isText(path);
    const size = isMedia ? 0 : Number(found.size);
    if (size > MAX_SEARCHED_BYTES) continue;
    bytes += size;
    if (bytes > limits.bytes) return null;
    files.push({ path, size, stamp: detailsRevision(found), mtimeMs: found.mtimeMs, isMedia });
  }
  return files;
}

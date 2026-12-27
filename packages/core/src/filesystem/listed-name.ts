import { join, posix } from "node:path";
import type { FileSystem } from "./filesystem.js";

/** Letter case and Unicode form set aside, as a Mac or Windows disk compares names. */
const folded = (name: string) => name.normalize("NFC").toLowerCase();

/**
 * Return the name as it appears in the folder. Prefer an exact match, then a unique match after
 * Unicode normalization and lowercasing. Keep the supplied name if the match is ambiguous, no entry
 * matches, or the folder can’t be read.
 */
export async function listedName(
  fs: Pick<FileSystem, "readdir">,
  folder: string,
  name: string,
): Promise<string> {
  const names = await fs.readdir(folder).catch((): string[] => []);
  if (names.includes(name)) return name;
  const same = names.filter((listed) => folded(listed) === folded(name));
  return same.length === 1 ? same[0]! : name;
}

/**
 * Resolve each name in the Nest-relative path from the root down, using the spelling in each
 * folder’s listing.
 */
export async function listedPath(
  fs: Pick<FileSystem, "readdir">,
  nestRoot: string,
  path: string,
): Promise<string> {
  let listed = ".";
  for (const name of posix.normalize(path).split("/")) {
    if (name === "" || name === ".") continue;
    listed = posix.join(listed, await listedName(fs, join(nestRoot, listed), name));
  }
  return listed;
}

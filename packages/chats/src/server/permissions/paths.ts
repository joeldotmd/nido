import { readlink, realpath } from "node:fs/promises";
import path from "node:path";

/** Whether `inner` is `folder` or inside it. Both are full paths with no links left to follow. */
export function isInside(folder: string, inner: string): boolean {
  const relative = path.relative(folder, inner);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}

/**
 * Where `file` really is, with every link followed, also when it doesn't exist yet: links resolve
 * through its deepest existing folder, and the missing names are added back. A link to a file that
 * doesn't exist yet is followed too, since writing through it creates that file. Throws for a
 * relative path, a link loop, and a `..`, which a link before it could send elsewhere.
 */
export async function realPath(file: string, links = 0): Promise<string> {
  if (!path.isAbsolute(file)) throw new Error("A path to check must be absolute.");
  if (file.split(/[\\/]/).includes("..")) throw new Error("A path to check can't go up.");
  if (links > 40) throw new Error("Too many links to follow.");
  const missing: string[] = [];
  let existing = path.resolve(file);
  for (;;) {
    try {
      return path.join(await realpath(existing), ...missing.reverse());
    } catch (error) {
      const parent = path.dirname(existing);
      if (!isMissing(error) || parent === existing) throw error;
      const link = await linkTarget(existing);
      if (link !== null) {
        const from = await realPath(parent, links + 1);
        const target = path.isAbsolute(link) ? link : `${from}${path.sep}${link}`;
        // Joined as written, so a `..` in the link is refused rather than folded away.
        return realPath([target, ...missing.reverse()].join(path.sep), links + 1);
      }
      missing.push(path.basename(existing));
      existing = parent;
    }
  }
}

/** Where the link at `file` points, as written, or null when `file` isn't a link. */
async function linkTarget(file: string): Promise<string | null> {
  try {
    return await readlink(file);
  } catch {
    return null;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

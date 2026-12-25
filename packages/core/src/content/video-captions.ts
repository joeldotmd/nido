import { readdir } from "node:fs/promises";
import { dirname, posix } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { VideoCaptions } from "./content-contract.js";
import { assertSafeParentChain, resolveContentPath } from "./inspect.js";
import { fileExtension, mediaInfoFor } from "./media-types.js";
import { ContentReadError } from "./read.js";
import { ContentInspectError } from "./types.js";

/**
 * Finds the `.vtt` file beside a video with the same base name, preferring an exact `.vtt` over
 * other letter cases. Refuses paths outside the Nest and symlinks at the path or above it, and
 * never picks a captions file that is a symlink.
 */
export async function findVideoCaptions(nestRoot: string, path: string): Promise<VideoCaptions> {
  const resolved = resolveContentPath(nestRoot, path);
  const name = posix.basename(resolved.relativePath);
  if (mediaInfoFor(name).preview !== "video") {
    throw new ContentReadError(`Content path is not a video: "${path}"`, "it isn't a video");
  }
  await assertSafeParentChain(nodeFileSystem, resolved.rootPath, resolved.relativePath, path);

  const entry = await nodeFileSystem.stat(resolved.absolutePath);
  if (!entry) throw new ContentInspectError("not-found", `Content path does not exist: "${path}"`);
  if (entry.kind === "symlink") {
    throw new ContentInspectError("outside-root", `Content path is a symlink: "${path}"`);
  }
  if (entry.kind !== "file") {
    throw new ContentReadError(`Content path is not a file: "${path}"`, "it isn't a regular file");
  }

  const base = name.slice(0, name.length - fileExtension(name).length - 1);
  const siblings = await readdir(dirname(resolved.absolutePath), { withFileTypes: true });
  const captions = siblings
    .filter(
      (sibling) =>
        sibling.isFile() &&
        fileExtension(sibling.name).toLowerCase() === "vtt" &&
        sibling.name.slice(0, -".vtt".length) === base,
    )
    .map((sibling) => sibling.name)
    .sort((a, b) => Number(b.endsWith(".vtt")) - Number(a.endsWith(".vtt")) || a.localeCompare(b));
  const found = captions[0];
  if (!found) return { path: null };
  const folder = posix.dirname(resolved.relativePath);
  return { path: folder === "." ? found : `${folder}/${found}` };
}

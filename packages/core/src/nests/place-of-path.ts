import { dirname, join } from "node:path";
import { canonicalGitPath, gitRelativePath, hasGitMarker } from "../content/git-repository.js";
import { findNidoNestRoot } from "../content/nido-roots.js";
import { isPathInside } from "../content/transfer-path.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { Root } from "./roots.js";

/** The innermost Nest or Git repository containing a file or folder. */
export type PlaceOfPath = {
  /** A worktree counts as a repository. */
  kind: "nest" | "repository";
  root: string;
  /** Relative to `root`, with `/`. */
  path: string;
  /** The Nest whose turn a change takes. A repository can be inside a Nest. */
  nestRoot: string | null;
};

async function kindAt(folder: string): Promise<PlaceOfPath["kind"] | null> {
  const nest = await nodeFileSystem.stat(join(folder, ".nido", "nest.json"));
  if (nest?.kind === "file") return "nest";
  return (await hasGitMarker(folder)) ? "repository" : null;
}

/**
 * Finds the innermost Nest, repository, or worktree around `path`, if one of `roots` contains it.
 * Otherwise returns null. Resolve symlinks in `path` first. For a new item, resolve its folder.
 */
export async function placeOfPath(
  path: string,
  roots: readonly Pick<Root, "kind" | "path">[],
): Promise<PlaceOfPath | null> {
  const listed = await Promise.all(
    roots.map(async ({ kind, path: root }) => ({ kind, root: await canonicalGitPath(root) })),
  );
  const around = listed
    .filter(({ root }) => isPathInside(root, path))
    .sort((a, b) => b.root.length - a.root.length)[0];
  if (!around) return null;

  let root = path === around.root ? path : dirname(path);
  let kind = root === around.root ? null : await kindAt(root);
  while (kind === null && root !== around.root) {
    root = dirname(root);
    kind = root === around.root ? null : await kindAt(root);
  }
  kind ??= around.kind === "nest" ? "nest" : "repository";
  const nestRoot = kind === "nest" ? root : await findNidoNestRoot(root);
  return { kind, root, path: gitRelativePath(root, path) || ".", nestRoot };
}

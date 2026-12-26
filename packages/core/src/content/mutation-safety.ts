import { posix, relative, sep } from "node:path";
import type { FileSystem } from "../filesystem/filesystem.js";
import { isGitName, isNidoName } from "../filesystem/nest-exclusions.js";
import {
  inspectPathChain,
  resolvePathWithinRoot,
  type ResolvedPathWithinRoot,
} from "../filesystem/path-safety.js";

/** The `.nido` or `.git` in a path Nido won't write to. */
export type ProtectedName = {
  /** As the path writes it, such as `.GIT`. */
  name: string;
  /** It's the path's own last name, not a folder above it. */
  ownName: boolean;
};

/** A path in `.nido` or a `.git`, where Nido never writes. Its message names the folder. */
export class ProtectedContentPathError extends Error {
  constructor(
    readonly folder: ".nido" | ".git",
    readonly path: string,
    readonly protectedName: ProtectedName,
  ) {
    super(`Unable to write in \`${folder}\`: \`${path}\``);
    this.name = "ProtectedContentPathError";
  }
}

/** A path under a file: the file, at `ancestor`, is where a folder above it should be. */
export class NonDirectoryAncestorError extends Error {
  constructor(
    readonly path: string,
    /** The file's path from the root. */
    readonly ancestor: string,
  ) {
    super(`Content mutation path has a non-directory ancestor: "${path}"`);
    this.name = "NonDirectoryAncestorError";
  }
}

/** The first name in `relativePath` that `matches`, if any. */
function protectedNameIn(
  relativePath: string,
  matches: (name: string) => boolean,
): ProtectedName | null {
  const names = relativePath.split("/");
  const at = names.findIndex(matches);
  return at === -1 ? null : { name: names[at]!, ownName: at === names.length - 1 };
}

/**
 * A Nest path Nido may act on: inside the root, outside `.nido`, and reached through no symlink or
 * file. Giving a file or folder an ID checks only this, since it writes Nido's record, not the
 * item.
 */
export async function resolveSafeContentPath(
  fs: Pick<FileSystem, "stat">,
  rootPath: string,
  inputPath: string,
): Promise<ResolvedPathWithinRoot> {
  const resolved = resolvePathWithinRoot(rootPath, inputPath);
  const nido = protectedNameIn(resolved.relativePath, (name) => isNidoName(name));
  if (nido) throw new ProtectedContentPathError(".nido", inputPath, nido);

  const parent = resolved.relativePath === "." ? "." : posix.dirname(resolved.relativePath);
  const issue = await inspectPathChain(fs, resolved.rootPath, parent);
  if (!issue) return resolved;

  if (issue.kind === "root-ancestor-symlink" || issue.kind === "root-symlink") {
    throw new Error(`Content mutation root traverses a symlink: "${inputPath}"`);
  }
  if (issue.kind === "root-ancestor-not-directory" || issue.kind === "root-not-directory") {
    throw new Error(`Content mutation root is not a directory: "${rootPath}"`);
  }
  if (issue.kind === "symlink") {
    throw new Error(`Content mutation path traverses a symlink ancestor: "${inputPath}"`);
  }
  const ancestor = relative(resolved.rootPath, issue.path).split(sep).join("/");
  throw new NonDirectoryAncestorError(inputPath, ancestor);
}

/**
 * The target of a create, edit, move or copy: a safe content path that isn't in a `.git`, since
 * Nido never writes there.
 */
export async function resolveSafeContentMutationTarget(
  fs: Pick<FileSystem, "stat">,
  rootPath: string,
  inputPath: string,
): Promise<ResolvedPathWithinRoot> {
  const git = protectedNameIn(resolvePathWithinRoot(rootPath, inputPath).relativePath, (name) =>
    isGitName(name),
  );
  if (git) throw new ProtectedContentPathError(".git", inputPath, git);
  return resolveSafeContentPath(fs, rootPath, inputPath);
}

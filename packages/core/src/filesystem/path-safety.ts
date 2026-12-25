import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { FileSystem } from "./filesystem.js";

export type ResolvedPathWithinRoot = {
  rootPath: string;
  absolutePath: string;
  relativePath: string;
};

export type PathChainIssue =
  | { kind: "root-ancestor-symlink"; path: string }
  | { kind: "root-ancestor-not-directory"; path: string }
  | { kind: "root-symlink"; path: string }
  | { kind: "root-not-directory"; path: string }
  | { kind: "symlink"; path: string }
  | { kind: "ancestor-not-directory"; path: string };

function toDomainPath(path: string): string {
  return path.split(sep).join("/");
}

export function resolvePathWithinRoot(rootPath: string, inputPath: string): ResolvedPathWithinRoot {
  const root = resolve(rootPath);
  const target = isAbsolute(inputPath) ? resolve(inputPath) : resolve(root, inputPath);
  const relativePath = relative(root, target);

  if (relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error(`Path escapes content root: "${inputPath}"`);
  }

  return {
    rootPath: root,
    absolutePath: target,
    relativePath: relativePath === "" ? "." : toDomainPath(relativePath),
  };
}

export async function inspectPathChain(
  fs: Pick<FileSystem, "stat">,
  rootPath: string,
  relativePath: string,
): Promise<PathChainIssue | null> {
  const rootParent = dirname(resolve(rootPath));
  const parentStat = await fs.stat(rootParent);
  if (parentStat?.kind === "symlink") {
    return { kind: "root-ancestor-symlink", path: rootParent };
  }
  if (parentStat && parentStat.kind !== "directory") {
    return { kind: "root-ancestor-not-directory", path: rootParent };
  }

  const rootStat = await fs.stat(rootPath);
  if (rootStat?.kind === "symlink") {
    return { kind: "root-symlink", path: rootPath };
  }
  if (rootStat && rootStat.kind !== "directory") {
    return { kind: "root-not-directory", path: rootPath };
  }
  if (!rootStat) {
    return null;
  }

  if (relativePath === ".") {
    return null;
  }

  const segments = relativePath.split("/").filter(Boolean);
  let current = rootPath;

  for (let index = 0; index < segments.length; index++) {
    current = join(current, segments[index]!);
    const stat = await fs.stat(current);
    if (!stat) {
      return null;
    }
    if (stat.kind === "symlink") {
      return { kind: "symlink", path: current };
    }
    if (index < segments.length - 1 && stat.kind !== "directory") {
      return { kind: "ancestor-not-directory", path: current };
    }
  }

  return null;
}

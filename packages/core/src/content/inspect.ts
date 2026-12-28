import { basename, dirname, extname, join, posix } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isNidoName } from "../filesystem/nest-exclusions.js";
import {
  inspectPathChain,
  resolvePathWithinRoot,
  type ResolvedPathWithinRoot,
} from "../filesystem/path-safety.js";
import { isGitRepositoryRoot } from "./git-repository.js";
import { parseReferenceFile } from "./reference.js";
import {
  ContentInspectError,
  type ContainerNode,
  type DiscoveryEntry,
  type FileNode,
  type InvalidReferenceEntry,
  type PageNode,
  type ReferenceResolutionStatus,
  type ReferenceTarget,
  type ReferenceNode,
  type SymlinkEntry,
  type UnsupportedEntry,
} from "./types.js";

export type InspectContentOptions = {
  fs?: Pick<FileSystem, "stat" | "readText">;
  resolveReference?: (target: ReferenceTarget) => Promise<ReferenceResolutionStatus>;
  /** Marks a folder as a Git repository. Defaults to `isGitRepositoryRoot`, which asks Git. */
  isRepositoryRoot?: (absolutePath: string) => Promise<boolean>;
  /** Gives a Page folder's `page.md` as the file it is, instead of as its Page. */
  pageFileAsFile?: boolean;
  /**
   * Listings can show a plain folder when permissions block access to `.git` or `page.md`.
   * Leave this off when opening, changing, or assigning an ID to the folder so a page can't get
   * a second ID.
   */
  unreadableAsFolder?: boolean;
};

function parentPathFor(path: string): string | null {
  if (path === ".") return null;
  const parent = posix.dirname(path);
  return parent === "." ? "." : parent;
}

function isSystemPath(relativePath: string, absolutePath: string): boolean {
  if (isNidoName(basename(absolutePath))) return true;
  return relativePath.split("/").some((name) => isNidoName(name));
}

function contentName(absolutePath: string): string {
  const name = basename(absolutePath);
  return name === "" ? absolutePath : name;
}

function pagePathForContainer(relativePath: string): string {
  return relativePath === "." ? "page.md" : posix.join(relativePath, "page.md");
}

function discoveryBase(relativePath: string, absolutePath: string) {
  return {
    path: relativePath,
    name: contentName(absolutePath),
    parentPath: parentPathFor(relativePath),
    system: isSystemPath(relativePath, absolutePath),
  };
}

/** Resolves a path inside the Nest, or refuses one that escapes it with `outside-root`. */
export function resolveContentPath(rootPath: string, inputPath: string): ResolvedPathWithinRoot {
  try {
    return resolvePathWithinRoot(rootPath, inputPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ContentInspectError("outside-root", message);
  }
}

/** Refuses a path whose Nest top or parent folders are symlinks or aren't folders. */
export async function assertSafeParentChain(
  fs: Pick<FileSystem, "stat">,
  rootPath: string,
  relativePath: string,
  inputPath: string,
): Promise<void> {
  const parentRelativePath = relativePath === "." ? "." : posix.dirname(relativePath);
  const chainIssue = await inspectPathChain(fs, rootPath, parentRelativePath);

  if (chainIssue?.kind === "root-ancestor-symlink" || chainIssue?.kind === "root-symlink") {
    throw new ContentInspectError(
      "outside-root",
      `Content root traverses a symlink: "${inputPath}"`,
    );
  }
  if (
    chainIssue?.kind === "root-ancestor-not-directory" ||
    chainIssue?.kind === "root-not-directory"
  ) {
    throw new ContentInspectError(
      "outside-root",
      `Content root must be a directory: "${rootPath}"`,
    );
  }
  if (chainIssue?.kind === "symlink") {
    throw new ContentInspectError(
      "outside-root",
      `Content path traverses a symlink ancestor: "${inputPath}"`,
    );
  }
  if (chainIssue?.kind === "ancestor-not-directory") {
    throw new ContentInspectError(
      "not-found",
      `Content path has a non-directory ancestor: "${inputPath}"`,
    );
  }
}

export async function inspectContent(
  rootPath: string,
  inputPath: string,
  options: InspectContentOptions = {},
): Promise<DiscoveryEntry> {
  const fs = options.fs ?? nodeFileSystem;
  const isRepositoryRoot =
    options.isRepositoryRoot ?? ((path: string) => isGitRepositoryRoot(path, fs));

  const resolved = resolveContentPath(rootPath, inputPath);

  await assertSafeParentChain(fs, resolved.rootPath, resolved.relativePath, inputPath);

  const entry = await fs.stat(resolved.absolutePath);
  if (!entry) {
    throw new ContentInspectError("not-found", `Content path does not exist: "${inputPath}"`);
  }

  const base = discoveryBase(resolved.relativePath, resolved.absolutePath);

  if (entry.kind === "symlink") {
    const symlink: SymlinkEntry = { entryKind: "symlink", ...base };
    return symlink;
  }

  if (entry.kind === "other") {
    const unsupported: UnsupportedEntry = { entryKind: "unsupported", ...base };
    return unsupported;
  }

  if (entry.kind === "directory") {
    let repository: { kind: "git" } | undefined;
    let pageEntry: Awaited<ReturnType<typeof fs.stat>>;
    try {
      if (await isRepositoryRoot(resolved.absolutePath)) repository = { kind: "git" };
      pageEntry = await fs.stat(join(resolved.absolutePath, "page.md"));
    } catch (error) {
      if (!options.unreadableAsFolder || !isPermissionError(error)) throw error;
      const unreadable: ContainerNode = { kind: "container", ...base };
      return unreadable;
    }
    if (pageEntry?.kind === "file") {
      const node: PageNode = {
        kind: "page",
        ...base,
        ...(repository ? { repository } : {}),
        representation: "page-container",
        pagePath: pagePathForContainer(resolved.relativePath),
      };
      return node;
    }

    const node: ContainerNode = {
      kind: "container",
      ...base,
      ...(repository ? { repository } : {}),
    };
    return node;
  }

  if (extname(resolved.absolutePath).toLowerCase() === ".nido-ref") {
    try {
      const parsed = parseReferenceFile(await fs.readText(resolved.absolutePath));
      const resolution = options.resolveReference
        ? await options.resolveReference(parsed.target)
        : "unchecked";
      const node: ReferenceNode = {
        kind: "reference",
        ...base,
        referenceSchema: parsed.referenceSchema,
        target: parsed.target,
        ...(parsed.label ? { label: parsed.label } : {}),
        resolution,
      };
      return node;
    } catch (error) {
      const invalid: InvalidReferenceEntry = {
        entryKind: "invalid-reference",
        ...base,
        error: error instanceof Error ? error.message : String(error),
      };
      return invalid;
    }
  }

  if (extname(resolved.absolutePath).toLowerCase() === ".md") {
    if (basename(resolved.absolutePath) === "page.md" && !options.pageFileAsFile) {
      const pageContainerPath = posix.dirname(resolved.relativePath);
      const pageContainerAbsolutePath = dirname(resolved.absolutePath);
      const parentEntry = await fs.stat(pageContainerAbsolutePath);
      if (parentEntry?.kind === "directory") {
        const repository = (await isRepositoryRoot(pageContainerAbsolutePath))
          ? { kind: "git" as const }
          : undefined;
        const node: PageNode = {
          kind: "page",
          path: pageContainerPath,
          name: contentName(pageContainerAbsolutePath),
          parentPath: parentPathFor(pageContainerPath),
          system: isSystemPath(pageContainerPath, pageContainerAbsolutePath),
          ...(repository ? { repository } : {}),
          representation: "page-container",
          pagePath: resolved.relativePath,
        };
        return node;
      }
    }

    const node: PageNode = {
      kind: "page",
      ...base,
      representation: "standalone-markdown",
      pagePath: resolved.relativePath,
    };
    return node;
  }

  const node: FileNode = { kind: "file", ...base };
  return node;
}

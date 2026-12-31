import { join, posix, sep } from "node:path";
import { fileErrorCode, isMissingPathError, isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem, type FileSystemName } from "../filesystem/filesystem.js";
import { isInternalPath, isGitName, isNidoTempName } from "../filesystem/nest-exclusions.js";
import type { ItemSummary } from "./content-contract.js";
import {
  gitRelativePath,
  isGitIgnored,
  nodeGitRepositoryService,
  type GitRepositoryService,
} from "./git-repository.js";
import { gitignoreFiles } from "./gitignore-files.js";
import { classifyHidden, type HiddenReason, type HiddenRules } from "./hidden-rules.js";
import { assertSafeParentChain, resolveContentPath } from "./inspect.js";
import { ContentInspectError } from "./types.js";

export type FileWalkFileSystem = Pick<FileSystem, "stat"> &
  Required<Pick<FileSystem, "readEntries">>;

export type WalkFilesOptions = {
  hidden: HiddenRules;
  git?: GitRepositoryService;
  /**
   * Supply ignored paths for all repositories when the process can't run commands.
   * Use paths relative to the starting folder and end folder names with `/`.
   * Even an empty set skips repository checks.
   */
  ignoredPaths?: ReadonlySet<string>;
  /** Bypasses `hideDotfiles` for matching names. Other rules still apply. */
  namedDotfiles?: (name: string) => boolean;
  /** Skips the path and its contents so neither counts toward `maxEntries`. */
  skip?: (path: string) => boolean;
  /** Checks for cancellation before reading each folder and keeps entries already listed. */
  signal?: AbortSignal;
  /** Returns up to 100,000 entries by default, including folders and symlinks. */
  maxEntries?: number;
  fs?: FileWalkFileSystem;
};

export type WalkedEntry = {
  /** Relative to the starting folder, with `/` between names. */
  path: string;
  kind: "file" | "directory" | "symlink";
  hidden: ItemSummary["hidden"];
};

export type WalkStop = "signal" | "limit";

export type FileWalk = {
  /** Folders precede their contents. Siblings sort by UTF-16 code unit. */
  entries: WalkedEntry[];
  /** Counts subfolders we lack permission to read. Their names stay in `entries`. */
  unreadable: number;
  stopped: WalkStop | null;
};

type Repository = { root: string | null; ignored: ReadonlySet<string> };

/** Each folder's names are read all at once. This limit applies to the entries we keep. */
export const DEFAULT_MAX_ENTRIES = 100_000;

const NO_REPOSITORY: Repository = { root: null, ignored: new Set() };

/** Outside every repository, with no `.gitignore` found so far. */
const OUTSIDE: Repository = { root: null, ignored: new Set() };

type Folder = {
  /** Relative to the starting folder, which has path "". */
  path: string;
  repository: Repository;
  /** Relative to the repository root, which has path "". */
  repositoryPath: string;
  ignored: boolean;
  /** Children can inherit this folder's hidden status when `showHidden` is on. */
  revealedBy: HiddenReason | null;
};

const childPath = (folder: string, name: string) => (folder === "" ? name : `${folder}/${name}`);

async function repositoryRootOf(git: GitRepositoryService, folder: string): Promise<string | null> {
  try {
    return await git.findRepositoryRoot(folder);
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return null;
    throw error;
  }
}

/**
 * List files, folders, and symlinks without following links or reading `.nido` settings.
 * Even with hidden files visible, skip `.git`, `.nido`, and temporary files from saves.
 * Nested repositories use their own ignore rules unless the caller supplies `ignoredPaths`.
 */
export async function walkFiles(
  rootPath: string,
  inputPath: string,
  options: WalkFilesOptions,
): Promise<FileWalk> {
  const { ignoredPaths, namedDotfiles, skip, signal, maxEntries = DEFAULT_MAX_ENTRIES } = options;
  const fs = options.fs ?? nodeFileSystem;
  const git = options.git ?? nodeGitRepositoryService;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError(`Unable to list files. Limit ${maxEntries} must be a positive integer.`);
  }
  const start = resolveContentPath(rootPath, inputPath);
  await assertSafeParentChain(fs, start.rootPath, start.relativePath, inputPath);
  const target = await fs.stat(start.absolutePath);
  if (!target) {
    throw new ContentInspectError("not-found", `Unable to find \`${inputPath}\`.`);
  }
  if (target.kind === "symlink") {
    throw new ContentInspectError("outside-root", `Unable to search symlink \`${inputPath}\`.`);
  }
  if (isInternalPath(start.absolutePath.split(sep).join("/"))) {
    throw new ContentInspectError(
      "not-traversable",
      "Unable to search inside `.git` or `.nido`. Choose another folder.",
    );
  }
  if (target.kind !== "directory") {
    throw new ContentInspectError(
      "not-traversable",
      `Unable to search \`${inputPath}\`. Choose a folder outside \`.git\` and \`.nido\`.`,
    );
  }

  // Hidden patterns stay relative to the root even when we start in a subfolder.
  const base = posix.join(options.hidden.base ?? ".", start.relativePath);
  const canonicalStart = ignoredPaths ? "" : await git.canonicalPath(start.absolutePath);
  const gitignores = gitignoreFiles(start.rootPath, git, fs);
  const entries: WalkedEntry[] = [];
  let unreadable = 0;
  let stopped: WalkStop | null = null;
  let foundGitignore = false;

  const inOwnRepository = async (folder: Folder): Promise<Folder> => {
    const absolutePath = join(canonicalStart, folder.path);
    const root = await repositoryRootOf(git, absolutePath);
    // An empty `.git` can still resolve to the enclosing repository.
    if (root !== null && root === folder.repository.root) return folder;
    if (root === null) return { ...folder, repository: NO_REPOSITORY, ignored: false };
    // A damaged index can prevent Git from reporting ignored paths.
    const ignored = await git.ignoredPathSnapshot(root).catch(() => new Set<string>());
    return {
      ...folder,
      repository: { root, ignored },
      repositoryPath: gitRelativePath(root, absolutePath),
      ignored: false,
    };
  };

  const readFolder = async (folder: Folder): Promise<FileSystemName[]> => {
    try {
      return await fs.readEntries(join(start.absolutePath, folder.path));
    } catch (error) {
      if (folder.path === "") throw error;
      if (isPermissionError(error)) unreadable += 1;
      else if (!isMissingPathError(error)) throw error;
      return [];
    }
  };

  const visit = async (found: Folder): Promise<void> => {
    if (signal?.aborted) stopped = "signal";
    if (stopped) return;
    const names = await readFolder(found);
    const nested =
      !ignoredPaths &&
      found.path !== "" &&
      names.some(({ name, kind }) => isGitName(name) && (kind === "directory" || kind === "file"));
    const folder = nested ? await inOwnRepository(found) : found;
    if (
      folder.repository === OUTSIDE &&
      names.some(({ name, kind }) => name === ".gitignore" && kind === "file")
    ) {
      foundGitignore = true;
      return;
    }
    const { ignored } = folder.repository;
    const folderRules = { ...options.hidden, base: posix.join(base, folder.path) };

    names.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const { name, kind } of names) {
      if (kind === "other" || isInternalPath(name) || isNidoTempName(name)) continue;
      const path = childPath(folder.path, name);
      if (skip?.(path)) continue;
      const repositoryPath = childPath(folder.repositoryPath, name);
      const gitIgnored =
        folder.ignored || ignored.has(repositoryPath) || ignored.has(`${repositoryPath}/`);
      const facts = { gitIgnored, implementation: false };
      // Naming a hidden folder leaves the dotfile rule in effect for its contents.
      const named = name.startsWith(".") && namedDotfiles?.(name);
      const rules = named ? { ...folderRules, hideDotfiles: false } : folderRules;
      // When a hidden folder is visible, use the full path to see which rule applies.
      const { show, reason } = folder.revealedBy
        ? classifyHidden(path, { ...rules, base }, facts)
        : classifyHidden(name, rules, facts);
      if (!show) continue;
      if (entries.length === maxEntries) {
        stopped = "limit";
        return;
      }
      entries.push({ path, kind, hidden: { gitIgnored, revealedBy: reason } });
      if (kind !== "directory") continue;
      await visit({
        path,
        repository: folder.repository,
        repositoryPath,
        ignored: gitIgnored,
        revealedBy: reason,
      });
      if (stopped || foundGitignore) return;
    }
  };

  const top: Folder = {
    path: "",
    repository: ignoredPaths ? { root: null, ignored: ignoredPaths } : NO_REPOSITORY,
    repositoryPath: ignoredPaths || start.relativePath === "." ? "" : start.relativePath,
    ignored: false,
    revealedBy: null,
  };
  if (ignoredPaths) {
    await visit(top);
  } else {
    const visitTop = async (folder: Folder) => {
      const { repository, repositoryPath } = folder;
      // Starting inside an ignored folder explicitly reveals its contents.
      const startIgnored = isGitIgnored(repository.ignored, repositoryPath);
      await visit(
        startIgnored ? { ...folder, repository: { ...repository, ignored: new Set() } } : folder,
      );
    };
    const inside = await inOwnRepository(top);
    if (inside.repository.root !== null || !(await gitignores.applyIn(start.relativePath))) {
      await visitTop(inside);
    } else {
      foundGitignore = await gitignores.foundFor(start.relativePath, []);
      if (!foundGitignore) await visitTop({ ...inside, repository: OUTSIDE });
      if (foundGitignore) {
        // A nested `.gitignore` can make Git report a parent folder as ignored. Restart with
        // Git's results so searches that never find a `.gitignore` need no preliminary scan.
        const ignored = await gitignores.ignored();
        if (signal?.aborted) {
          // Keep the entries we have instead of starting over.
          stopped = "signal";
        } else {
          foundGitignore = false;
          entries.length = 0;
          unreadable = 0;
          await visitTop({ ...inside, repository: { root: null, ignored } });
        }
      }
    }
  }
  return { entries, unreadable, stopped };
}

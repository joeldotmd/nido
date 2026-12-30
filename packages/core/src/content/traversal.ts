import { join, posix, relative, resolve, sep } from "node:path";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isNidoTempName } from "../filesystem/nest-exclusions.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import type { ItemSummary, SortOrder } from "./content-contract.js";
import { entryMatchesItemTypes } from "./entry-item-types.js";
import { detailsOnce, readInOrder } from "./entry-reads.js";
import { sortEntries } from "./entry-sort.js";
import {
  gitRelativePath,
  isGitIgnored,
  isRepositoryRootIn,
  nodeGitRepositoryService,
  rememberRepositoryRoots,
  type GitRepositoryService,
} from "./git-repository.js";
import { gitignoreFiles } from "./gitignore-files.js";
import {
  classifyHidden,
  DEFAULT_HIDDEN_RULES,
  rulesInside,
  type HiddenReason,
  type HiddenRules,
} from "./hidden-rules.js";
import { assertSafeParentChain, inspectContent, type InspectContentOptions } from "./inspect.js";
import type { ItemType } from "./item-types.js";
import { matchingContentTreeEvents } from "./tree-type-filter.js";
import {
  ContentInspectError,
  type ContentTraversalSummary,
  type ContentTreeEvent,
  type ContentTreeNode,
  type DiscoveryEntry,
} from "./types.js";

export type ListContentOptions = Omit<InspectContentOptions, "fs" | "unreadableAsFolder"> & {
  fs?: Pick<FileSystem, "stat" | "readText" | "readdir" | "describe" | "readEntries">;
  /** Which items to hide. Defaults to `DEFAULT_HIDDEN_RULES`. */
  hidden?: HiddenRules;
  /** Sorts each folder's items, as `listItems` does. Without it, by name. */
  sortOrder?: SortOrder;
  /**
   * Only items of these types, as `--type` asks; every item when empty. A tree keeps the folders
   * that lead to them.
   */
  types?: readonly ItemType[];
  /** Shows `.nido` and browses inside it, as `--internal` does. */
  includeSystem?: boolean;
  /** Shows a repository's `.git` and browses inside it, as `--internal` does. */
  includeRepositoryInternal?: boolean;
  git?: GitRepositoryService;
};

export type ContentTraversalOptions = ListContentOptions & {
  maxDepth?: number;
  maxEntries?: number;
};

export type ListedContent = { entry: DiscoveryEntry; hidden: ItemSummary["hidden"] };

export type ContentTreeResult = {
  tree: ContentTreeNode;
  summary: ContentTraversalSummary;
};

function isPageContainer(entry: DiscoveryEntry): boolean {
  return "kind" in entry && entry.kind === "page" && entry.representation === "page-container";
}

function isPageFile(parent: DiscoveryEntry, name: string): boolean {
  return isPageContainer(parent) && name === "page.md";
}

function isDirectoryBacked(entry: DiscoveryEntry): boolean {
  return (
    "kind" in entry &&
    (entry.kind === "container" ||
      (entry.kind === "page" && entry.representation === "page-container"))
  );
}

function entryPath(parentPath: string, childName: string): string {
  return parentPath === "." ? childName : posix.join(parentPath, childName);
}

/** Inside `.nido` or `.git` when `--internal` asks for them, nothing is hidden. */
const SHOW_ALL: HiddenRules = {
  hideDotfiles: false,
  hideGitIgnored: false,
  patterns: [],
  showHidden: false,
};

/**
 * Whether `relativePath` is inside a `.nido` or `.git` that `includeSystem` or
 * `includeRepositoryInternal` opens.
 */
export function opensInternal(
  relativePath: string,
  options: Pick<ListContentOptions, "includeSystem" | "includeRepositoryInternal">,
): boolean {
  const segments = relativePath.split("/");
  return Boolean(
    (options.includeSystem && segments.includes(".nido")) ||
    (options.includeRepositoryInternal && segments.includes(".git")),
  );
}

function rulesFor(relativePath: string, rules: HiddenRules, options: ListContentOptions) {
  // The peek still decides about Nido's own entries in there, such as a Page folder's page.md.
  return opensInternal(relativePath, options)
    ? { ...SHOW_ALL, showHidden: rules.showHidden }
    : rules;
}

/** Entries Nido manages itself: a Page folder's `page.md`, `.nido` and a repository's `.git`. */
function isImplementationChild(
  parent: DiscoveryEntry,
  name: string,
  inRepository: boolean,
  options: ListContentOptions,
): boolean {
  if (isPageFile(parent, name)) return true;
  if (!options.includeSystem && name === ".nido") return true;
  return inRepository && !options.includeRepositoryInternal && name === ".git";
}

type FolderNames = { names: string[]; subfolders: string[] };

/**
 * Lists entry names and identifies subfolders, skipping Nido's temporary files.
 * Read names and types together when possible to avoid a separate `stat` for each file.
 */
async function readNames(
  rootPath: string,
  folder: string,
  fs: Pick<FileSystem, "stat" | "readdir" | "readEntries">,
): Promise<FolderNames> {
  const entries = fs.readEntries
    ? await fs.readEntries(folder)
    : await readInOrder(rootPath, await fs.readdir(folder), async (name) => ({
        name,
        // Keep the name so the listing can report the error when it reads the entry.
        kind: (await fs.stat(join(folder, name)).catch(() => null))?.kind,
      }));
  const kept = entries.filter(({ name }) => !isNidoTempName(name));
  return {
    names: kept.map(({ name }) => name).sort((a, b) => a.localeCompare(b)),
    subfolders: kept.filter(({ kind }) => kind === "directory").map(({ name }) => name),
  };
}

/**
 * Whether a folder's children are Git-ignored. Outside a repository, the `.gitignore` files under
 * `rootPath` decide.
 */
async function gitIgnoredChildren(
  rootPath: string,
  folder: string,
  subfolders: readonly string[],
  git: GitRepositoryService,
  fs: Pick<FileSystem, "stat">,
): Promise<(name: string) => boolean> {
  const folderAbsolutePath = join(rootPath, folder);
  const repositoryRoot = await git.findRepositoryRoot(folderAbsolutePath);
  if (!repositoryRoot) {
    const ignored = await gitignoreFiles(rootPath, git, fs).ignoredIn(folder, subfolders);
    return (name) => isGitIgnored(ignored, posix.join(folder, name));
  }
  const [snapshot, canonicalFolder] = await Promise.all([
    git.ignoredPathSnapshot(repositoryRoot),
    git.canonicalPath(folderAbsolutePath),
  ]);
  return (name) =>
    isGitIgnored(snapshot, gitRelativePath(repositoryRoot, join(canonicalFolder, name)));
}

function isInsideGitInternal(repositoryRoot: string, absolutePath: string): boolean {
  const rel = relative(resolve(repositoryRoot), resolve(absolutePath)).split(sep).join("/");
  return rel === ".git" || rel.startsWith(".git/");
}

async function findRepositoryForGitInternalPath(
  absolutePath: string,
  git: GitRepositoryService,
): Promise<string | null> {
  const parts = resolve(absolutePath).split(sep);
  const gitIndex = parts.lastIndexOf(".git");
  if (gitIndex <= 0) return null;
  const repositoryCandidate = parts.slice(0, gitIndex).join(sep) || sep;
  const [repositoryRoot, canonicalCandidate] = await Promise.all([
    git.findRepositoryRoot(repositoryCandidate),
    git.canonicalPath(repositoryCandidate),
  ]);
  return repositoryRoot && resolve(repositoryRoot) === resolve(canonicalCandidate)
    ? repositoryRoot
    : null;
}

function validateTraversalLimits(maxDepth: number, maxEntries: number): void {
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new Error("Content tree maxDepth must be a non-negative integer");
  }
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new Error("Content tree maxEntries must be a positive integer");
  }
}

/**
 * An explicit path opens even a hidden folder. Items excluded by `only` don't contribute to the
 * hidden count.
 */
export async function listContentWithHidden(
  rootPath: string,
  inputPath: string,
  options: ListContentOptions = {},
  only?: (relativePath: string) => boolean,
): Promise<{ entries: ListedContent[]; hiddenCount: number }> {
  const fs = options.fs ?? nodeFileSystem;
  const { entries, hiddenCount } = await readFolder(
    rootPath,
    inputPath,
    { ...options, fs },
    async (listed) => listed,
    only,
  );
  return {
    entries: options.sortOrder
      ? await sortEntries(rootPath, entries, ({ entry }) => entry, options.sortOrder, fs)
      : entries,
    hiddenCount,
  };
}

/**
 * Reads entries concurrently and returns the non-null results from `read` in name order. The
 * `fs` passed to `read` reuses the details already read for that entry.
 */
export async function readFolder<T, F extends NonNullable<ListContentOptions["fs"]>>(
  rootPath: string,
  inputPath: string,
  options: Omit<ListContentOptions, "fs" | "sortOrder"> & { fs: F },
  read: (listed: ListedContent, fs: F & Required<Pick<F, "describe">>) => Promise<T | null>,
  only?: (relativePath: string) => boolean,
): Promise<{ entries: T[]; hiddenCount: number }> {
  const fs = detailsOnce(options.fs);
  const resolved = resolvePathWithinRoot(rootPath, inputPath);
  const targetStat = await fs.stat(resolved.absolutePath);
  if (!targetStat) {
    throw new ContentInspectError("not-found", `Content path does not exist: "${inputPath}"`);
  }
  if (targetStat.kind !== "directory") return { entries: [], hiddenCount: 0 };

  // The folder's repository check and its Git-ignore lookup share one answer from Git.
  const git = rememberRepositoryRoots(options.git ?? nodeGitRepositoryService);
  const isRepositoryRoot =
    options.isRepositoryRoot ?? ((path: string) => isRepositoryRootIn(git, path, fs));
  const parentEntry = await inspectContent(rootPath, inputPath, {
    fs,
    resolveReference: options.resolveReference,
    isRepositoryRoot,
  });
  if (!options.includeSystem && parentEntry.system) return { entries: [], hiddenCount: 0 };

  const { names, subfolders } = await readNames(resolved.rootPath, resolved.absolutePath, fs);
  const isIgnored = await gitIgnoredChildren(
    resolved.rootPath,
    resolved.relativePath,
    subfolders,
    git,
    fs,
  );
  const rules = rulesInside(
    resolved.relativePath,
    rulesFor(resolved.relativePath, options.hidden ?? DEFAULT_HIDDEN_RULES, options),
    isIgnored("."),
  );
  const inRepository = "kind" in parentEntry && parentEntry.repository?.kind === "git";

  const shown: { name: string; relativePath: string; hidden: ListedContent["hidden"] }[] = [];
  let hiddenCount = 0;
  for (const name of names) {
    const relativePath = entryPath(resolved.relativePath, name);
    if (only && !only(relativePath)) continue;
    // `.nido`, `.git` and what's inside them show only because an include flag opens them, so
    // they count as revealed and never as Git-ignored.
    const opened = opensInternal(relativePath, options);
    const gitIgnored = !opened && isIgnored(name);
    const classified = classifyHidden(relativePath, rulesFor(relativePath, rules, options), {
      gitIgnored,
      implementation: isImplementationChild(parentEntry, name, inRepository, options),
    });
    const { show } = classified;
    const reason = show && opened ? "implementation" : classified.reason;
    if (!show) {
      hiddenCount += 1;
      continue;
    }
    shown.push({ name, relativePath, hidden: { gitIgnored, revealedBy: reason } });
  }

  const entries = await readInOrder(
    resolved.rootPath,
    shown,
    async ({ name, relativePath, hidden }) => {
      const entry = await inspectContent(rootPath, relativePath, {
        fs,
        resolveReference: options.resolveReference,
        isRepositoryRoot,
        pageFileAsFile: isPageFile(parentEntry, name),
        unreadableAsFolder: true,
      });
      if (!(await entryMatchesItemTypes(rootPath, entry, options.types ?? [], fs))) return null;
      return read({ entry, hidden }, fs);
    },
  );
  // Recheck the path from the Nest root to the listed folder on disk. Cached details would
  // hide a folder replaced by a symlink during the read.
  const first = shown[0];
  if (first) {
    await assertSafeParentChain(
      options.fs,
      resolved.rootPath,
      first.relativePath,
      first.relativePath,
    );
  }
  return { entries: entries.filter((entry) => entry !== null), hiddenCount };
}

/** Lists one folder, leaving out what the hidden-file rules hide. */
export async function listContent(
  rootPath: string,
  inputPath: string,
  options: ListContentOptions = {},
): Promise<DiscoveryEntry[]> {
  const { entries } = await listContentWithHidden(rootPath, inputPath, options);
  return entries.map(({ entry }) => entry);
}

/**
 * With `types`, keeps only the matching items and the folders that lead to them. The limits still
 * count every item walked.
 */
export async function* streamContentTree(
  rootPath: string,
  inputPath: string,
  options: ContentTraversalOptions = {},
): AsyncGenerator<ContentTreeEvent> {
  const types = options.types ?? [];
  if (types.length === 0) {
    yield* walkContentTree(rootPath, inputPath, options);
    return;
  }
  // Whether a folder stays depends on what's under it, so the whole walk comes first.
  const fs = options.fs ?? nodeFileSystem;
  const { tree, summary } = await collectContentTree(walkContentTree(rootPath, inputPath, options));
  yield* matchingContentTreeEvents({ tree, summary }, (entry) =>
    entryMatchesItemTypes(rootPath, entry, types, fs),
  );
}

async function* walkContentTree(
  rootPath: string,
  inputPath: string,
  options: ContentTraversalOptions,
): AsyncGenerator<ContentTreeEvent> {
  const fs = options.fs ?? nodeFileSystem;
  // The root's repository check and its containing repository share one answer from Git.
  const git = rememberRepositoryRoots(options.git ?? nodeGitRepositoryService);

  const resolvedRoot = resolvePathWithinRoot(rootPath, inputPath);
  const canonicalResolvedRoot = await git.canonicalPath(resolvedRoot.absolutePath);
  const canonicalTraversalPath = (absolutePath: string): string =>
    resolve(canonicalResolvedRoot, relative(resolvedRoot.absolutePath, absolutePath));
  const rootEntry = await inspectContent(rootPath, inputPath, {
    fs,
    resolveReference: options.resolveReference,
    isRepositoryRoot: (path) => isRepositoryRootIn(git, path, fs),
  });
  const containingRepository =
    (await git.findRepositoryRoot(resolvedRoot.absolutePath)) ??
    (await findRepositoryForGitInternalPath(resolvedRoot.absolutePath, git));
  const repositoryAware =
    Boolean(containingRepository) || ("kind" in rootEntry && rootEntry.repository?.kind === "git");
  const maxDepth = options.maxDepth ?? (repositoryAware ? 6 : 3);
  const maxEntries = options.maxEntries ?? (repositoryAware ? 1_000 : 200);
  validateTraversalLimits(maxDepth, maxEntries);
  const gitignores = gitignoreFiles(resolvedRoot.rootPath, git, fs);
  const ignoredSnapshots = new Map<string, Set<string>>();

  async function ignoredSnapshot(repositoryRoot: string): Promise<Set<string>> {
    const key = resolve(repositoryRoot);
    const cached = ignoredSnapshots.get(key);
    if (cached) return cached;
    const snapshot = await git.ignoredPathSnapshot(key);
    ignoredSnapshots.set(key, snapshot);
    return snapshot;
  }

  if (
    containingRepository &&
    isInsideGitInternal(containingRepository, canonicalResolvedRoot) &&
    !options.includeRepositoryInternal
  ) {
    throw new ContentInspectError(
      "not-traversable",
      'Repository-internal ".git" content requires explicit internal traversal',
    );
  }

  const explicitIgnoredRoot = containingRepository
    ? resolve(containingRepository) !== resolve(canonicalResolvedRoot) &&
      !isInsideGitInternal(containingRepository, canonicalResolvedRoot) &&
      isGitIgnored(
        await ignoredSnapshot(containingRepository),
        gitRelativePath(containingRepository, canonicalResolvedRoot),
      )
    : isGitIgnored(
        await gitignores.ignoredIn(resolvedRoot.relativePath, []),
        resolvedRoot.relativePath,
      );

  // A root the rules hide was asked for by path, so everything under it shows.
  const rules = rulesInside(
    resolvedRoot.relativePath,
    rulesFor(resolvedRoot.relativePath, options.hidden ?? DEFAULT_HIDDEN_RULES, options),
    explicitIgnoredRoot,
  );

  const summary: ContentTraversalSummary = {
    emittedEntries: 0,
    hiddenIgnoredEntries: 0,
    shownIgnoredEntries: 0,
    hiddenRepositoryInternals: 0,
    prunedRepositories: 0,
    truncatedByDepth: false,
    truncatedByEntries: false,
    maxDepth,
    maxEntries,
  };

  let stopped = false;

  function classifyChild(
    parent: DiscoveryEntry,
    name: string,
    childAbsolutePath: string,
    repositoryRoot: string | null,
    ignoredRelativePaths: ReadonlySet<string>,
  ) {
    const relativePath = entryPath(parent.path, name);
    const requestedSystemEntry = options.includeSystem && (parent.system || name === ".nido");
    const gitIgnored =
      !explicitIgnoredRoot &&
      !requestedSystemEntry &&
      isGitIgnored(
        ignoredRelativePaths,
        repositoryRoot
          ? gitRelativePath(repositoryRoot, canonicalTraversalPath(childAbsolutePath))
          : relativePath,
      );
    const implementation = isImplementationChild(parent, name, Boolean(repositoryRoot), options);
    return {
      gitIgnored,
      ...classifyHidden(relativePath, rulesFor(relativePath, rules, options), {
        gitIgnored,
        implementation,
      }),
    };
  }

  async function* visit(
    entry: DiscoveryEntry,
    absolutePath: string,
    depth: number,
    repositoryRoot: string | null,
    ignored: boolean,
    revealedBy: HiddenReason | null,
    isLastSibling: boolean,
    ancestorHasNextSibling: boolean[],
  ): AsyncGenerator<ContentTreeEvent> {
    if (stopped) return;
    if (summary.emittedEntries >= maxEntries) {
      summary.truncatedByEntries = true;
      stopped = true;
      return;
    }

    summary.emittedEntries += 1;
    if (ignored) summary.shownIgnoredEntries += 1;
    yield {
      kind: "entry",
      entry,
      depth,
      ignored,
      revealedBy,
      isLastSibling,
      ancestorHasNextSibling,
    };

    // Git-ignored and revealed implementation folders show as leaves.
    if (ignored || revealedBy === "implementation" || !isDirectoryBacked(entry)) return;
    if (!options.includeSystem && entry.system) return;

    const entryIsRepositoryRoot = "kind" in entry && entry.repository?.kind === "git";
    if (depth > 0 && entryIsRepositoryRoot) {
      summary.prunedRepositories += 1;
      return;
    }

    const currentRepositoryRoot = entryIsRepositoryRoot
      ? canonicalTraversalPath(absolutePath)
      : repositoryRoot;

    // Show unreadable subfolders as leaves. If the requested folder itself is unreadable, fail
    // the listing.
    const skipUnreadable = (error: unknown): null => {
      if (depth === 0 || !isPermissionError(error)) throw error;
      return null;
    };
    const found = await readNames(resolvedRoot.rootPath, absolutePath, fs).catch(skipUnreadable);
    if (!found) return;
    const { names, subfolders } = found;
    let ignoredRelativePaths: ReadonlySet<string> = new Set();
    if (!explicitIgnoredRoot && names.length > 0) {
      ignoredRelativePaths = currentRepositoryRoot
        ? await ignoredSnapshot(currentRepositoryRoot)
        : await gitignores.ignoredIn(
            entry.path,
            // Skip subfolders beyond the depth limit because their contents won't appear.
            depth >= maxDepth ? [] : subfolders,
          );
    }
    const classified = names.map((name) => {
      const childAbsolutePath = join(absolutePath, name);
      return {
        name,
        childAbsolutePath,
        ...classifyChild(
          entry,
          name,
          childAbsolutePath,
          currentRepositoryRoot,
          ignoredRelativePaths,
        ),
      };
    });

    if (depth >= maxDepth) {
      if (classified.some((child) => child.show)) summary.truncatedByDepth = true;
      return;
    }

    let visibleChildren: Array<{
      child: DiscoveryEntry;
      absolutePath: string;
      ignored: boolean;
      revealedBy: HiddenReason | null;
    }> = [];

    for (const { name, childAbsolutePath, gitIgnored, show, reason } of classified) {
      if (stopped) return;
      if (!show) {
        if (reason === "git-ignore") summary.hiddenIgnoredEntries += 1;
        if (reason === "implementation" && name === ".git") summary.hiddenRepositoryInternals += 1;
        continue;
      }

      const child = await inspectContent(rootPath, entryPath(entry.path, name), {
        fs,
        resolveReference: options.resolveReference,
        pageFileAsFile: isPageFile(entry, name),
        unreadableAsFolder: true,
      }).catch(skipUnreadable);
      if (!child) continue;
      visibleChildren.push({
        child,
        absolutePath: childAbsolutePath,
        ignored: gitIgnored,
        revealedBy: reason,
      });
    }

    if (options.sortOrder) {
      visibleChildren = await sortEntries(
        rootPath,
        visibleChildren,
        ({ child }) => child,
        options.sortOrder,
        fs,
      );
    }

    const childAncestorHasNextSibling =
      depth === 0 ? ancestorHasNextSibling : [...ancestorHasNextSibling, !isLastSibling];

    for (let index = 0; index < visibleChildren.length; index += 1) {
      if (stopped) return;
      if (summary.emittedEntries >= maxEntries) {
        summary.truncatedByEntries = true;
        stopped = true;
        return;
      }

      const child = visibleChildren[index]!;
      yield* visit(
        child.child,
        child.absolutePath,
        depth + 1,
        currentRepositoryRoot,
        child.ignored,
        child.revealedBy,
        index === visibleChildren.length - 1,
        childAncestorHasNextSibling,
      );
    }
  }

  const initialRepositoryRoot =
    "kind" in rootEntry && rootEntry.repository?.kind === "git"
      ? canonicalResolvedRoot
      : containingRepository;

  yield* visit(
    rootEntry,
    resolvedRoot.absolutePath,
    0,
    initialRepositoryRoot,
    false,
    null,
    true,
    [],
  );
  yield { kind: "summary", summary };
}

export async function treeContentWithSummary(
  rootPath: string,
  inputPath: string,
  options: ContentTraversalOptions = {},
): Promise<ContentTreeResult> {
  return collectContentTree(streamContentTree(rootPath, inputPath, options));
}

/** The tree and summary that a walk's events describe. */
export async function collectContentTree(
  events: AsyncIterable<ContentTreeEvent>,
): Promise<ContentTreeResult> {
  let root: ContentTreeNode | undefined;
  let summary: ContentTraversalSummary | undefined;
  const stack: ContentTreeNode[] = [];

  for await (const event of events) {
    if (event.kind === "summary") {
      summary = event.summary;
      continue;
    }

    const node: ContentTreeNode = {
      entry: event.entry,
      children: [],
    };
    if (event.ignored) node.ignored = true;
    if (event.revealedBy) node.revealedBy = event.revealedBy;

    if (event.depth === 0) {
      root = node;
      stack.length = 0;
      stack.push(node);
      continue;
    }

    stack.length = event.depth;
    const parent = stack[event.depth - 1];
    if (!parent) {
      throw new Error("Content tree stream produced an invalid depth sequence");
    }
    parent.children.push(node);
    stack[event.depth] = node;
  }

  if (!root) {
    throw new Error("Content tree traversal produced no root entry");
  }
  if (!summary) {
    throw new Error("Content tree traversal produced no summary");
  }
  return { tree: root, summary };
}

export async function treeContent(
  rootPath: string,
  inputPath: string,
  options: ContentTraversalOptions = {},
): Promise<ContentTreeNode> {
  return (await treeContentWithSummary(rootPath, inputPath, options)).tree;
}

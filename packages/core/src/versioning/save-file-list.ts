import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { isMissingPathError } from "../filesystem/file-errors.js";
import {
  nodeFileSystem,
  type FileSystemDetails,
  type FileSystemName,
} from "../filesystem/filesystem.js";
import { isGitName } from "../filesystem/nest-exclusions.js";
import { GitCommandError } from "../git/git-errors.js";
import { limiter } from "../utils/limiter.js";
import type { IgnoreCheck } from "./git-ignore-check.js";
import {
  classifyPath,
  isInside,
  RECORDS_FOLDER,
  type HistoryKind,
  type PathFacts,
  type SkipRule,
} from "./save-rules.js";
import type { RepositoryChoice, VersionHistorySettings } from "./version-history-settings.js";

/** Metadata used to detect changes since the last scan. */
export type FileFacts = { kind: "file" | "symlink"; size: number; mtimeNs: string; mode: number };

export type SaveWarning = {
  /** A Nest path, or "." for the Nest itself. */
  path: string;
  reason:
    /**
     * Keep the last saved copy. If the scan can't read a `.gitignore` whose rules apply,
     * keep the whole folder's last saved contents to avoid including ignored files.
     */
    | "unreadable"
    /** The name isn't valid text, so the file can't be opened by it. */
    | "unstorable-name"
    /** A socket, a pipe or a device. */
    | "unsupported-kind"
    /** It kept changing while it was read. The next save reads it again. */
    | "changing"
    /** Nothing in the Nest has exactly this name, letter case included. */
    | "device-only-folder-missing"
    /**
     * Git couldn't list the files tracked by the Nest's repository. For otherwise eligible files
     * matched by `.gitignore`, keep the last saved copy or skip the file if it has none.
     */
    | "tracked-files-unknown";
};

export type SaveFileSystem = {
  readEntries(path: string): Promise<FileSystemName[]>;
  describe(path: string): Promise<FileSystemDetails | null>;
  readText(path: string): Promise<string>;
  /** Whether the scan can enter the folder. Listing names alone doesn't require this permission. */
  canEnter(path: string): Promise<boolean>;
  isReadable(path: string): Promise<boolean>;
};

export const nodeSaveFileSystem: SaveFileSystem = {
  readEntries: nodeFileSystem.readEntries,
  describe: nodeFileSystem.describe,
  readText: nodeFileSystem.readText,
  canEnter: (path) => hasAccess(path, constants.X_OK),
  isReadable: (path) => hasAccess(path, constants.R_OK),
};

function hasAccess(path: string, mode: number): Promise<boolean> {
  return access(path, mode).then(
    () => true,
    () => false,
  );
}

export type SaveFileList = {
  /** The files to save, by Nest path and in path order. */
  main: Map<string, FileFacts>;
  deviceOnly: Map<string, FileFacts>;
  /** Files that keep their last saved copy. Use `isKept` to include files in unreadable folders. */
  keepPaths: Set<string>;
  /** Keep the last saved copy of every file under these folders. `""` means the whole Nest. */
  keepFolders: string[];
  /** What was left out, and by which rule. A folder counts once, without what's inside. */
  skipped: Map<string, SkipRule>;
  /**
   * Pass this set to `historyOf` when keeping a saved copy. It includes private ID records
   * and entire folders when the scan can't check individual records.
   */
  privateRecords: Set<string>;
  repositories: { path: string; choice: RepositoryChoice }[];
  warnings: SaveWarning[];
};

export function countFiles(...lists: ReadonlyMap<string, FileFacts>[]): {
  files: number;
  bytes: number;
} {
  let files = 0;
  let bytes = 0;
  for (const list of lists) {
    files += list.size;
    for (const { size } of list.values()) bytes += size;
  }
  return { files, bytes };
}

/** Null for anything that isn't a file or a link. */
export function fileFacts(details: FileSystemDetails | null): FileFacts | null {
  if (details === null || (details.kind !== "file" && details.kind !== "symlink")) return null;
  return {
    kind: details.kind,
    size: Number(details.size ?? 0),
    mtimeNs: details.mtimeNs ?? "",
    mode: details.mode ?? 0,
  };
}

export function sameFileFacts(a: FileFacts | null, b: FileFacts | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.size === b.size && a.mtimeNs === b.mtimeNs && a.mode === b.mode;
}

/** Whether to keep the last saved copy of this path. */
export function isKept(
  list: Pick<SaveFileList, "keepPaths" | "keepFolders">,
  path: string,
): boolean {
  return (
    list.keepPaths.has(path) ||
    list.keepFolders.some((folder) => folder === "" || isInside(path, folder))
  );
}

/** Limit concurrent file system calls so a large folder can't start thousands at once. */
const FILE_CONCURRENCY = 64;

/** The part of an ID record that says where its item is. */
export const RecordPathSchema = z.object({ path: z.string() });

/** Compares by code unit, so the order is the same on every device. */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type Found = {
  kind: PathFacts["kind"];
  /** Null if the metadata was unreadable or the entry is a socket, pipe, or device. */
  facts: FileFacts | null;
  problem?: "unreadable" | "unsupported-kind";
  /** The file to name in the warning when it prevents a scan of the whole folder. */
  cause?: string;
  /** The innermost repository that holds the path. */
  repository: string | null;
};

/**
 * List links as links without descending into linked folders. The scan reads file contents only
 * for ID records when a device-only folder is configured. In that case, the scan treats
 * linked records as private without reading their targets.
 *
 * The scan captures each record's metadata before reading it. If the metadata changes by save
 * time, rebuild the list because the record may now name a private item.
 */
export async function buildSaveFileList(input: {
  nestRoot: string;
  settings: VersionHistorySettings;
  isIgnored: IgnoreCheck;
  /** See `trackedIgnoredFiles`. */
  trackedIgnored: (nestRoot: string, gitName: string) => Promise<Set<string>>;
  /** The files of the last version in both histories. The facts are null when they aren't known. */
  lastVersion?: ReadonlyMap<string, FileFacts | null> | undefined;
  /** Lists only these Nest paths, and everything inside a named folder. The whole Nest if left out. */
  paths?: readonly string[] | undefined;
  fs?: SaveFileSystem;
}): Promise<SaveFileList> {
  const { nestRoot, settings, lastVersion, isIgnored } = input;
  const fs = input.fs ?? nodeSaveFileSystem;
  const run = limiter(FILE_CONCURRENCY);
  const hasPrivateItems = settings.deviceOnlyFolders.length > 0;
  const absolute = (path: string) => (path === "" ? nestRoot : join(nestRoot, ...path.split("/")));
  const named = input.paths && new Set(input.paths);
  const aboveNamed = new Set(input.paths?.flatMap(foldersAbove));
  const list: SaveFileList = {
    main: new Map(),
    deviceOnly: new Map(),
    keepPaths: new Set(),
    keepFolders: [],
    skipped: new Map(),
    privateRecords: new Set(),
    repositories: [],
    warnings: [],
  };
  const found = new Map<string, Found>();
  let ownGitName: string | undefined;

  const decide = (path: string, facts: PathFacts, repository: string | null) =>
    classifyPath(path, facts, settings, {
      repositories: repository === null ? [] : [repository],
      foldersChecked: true,
      privateRecords: list.privateRecords,
    });
  const warn = (path: string, reason: SaveWarning["reason"]) =>
    list.warnings.push({ path, reason });
  // Bytes that aren't valid text are listed as U+FFFD, and nothing opens by that name.
  const warnIfUnstorable = (path: string) => {
    if (path.slice(path.lastIndexOf("/") + 1).includes("\uFFFD")) warn(path, "unstorable-name");
  };

  async function walkFolder(folder: string, all: boolean, above: string | null): Promise<void> {
    let entries: FileSystemName[];
    try {
      entries = await run(() => fs.readEntries(absolute(folder)));
    } catch (error) {
      // A Nest that's gone, such as on a drive that isn't connected, must not empty its history.
      if (folder !== "" && isMissingPathError(error)) return warnIfUnstorable(folder);
      return keepFolder(folder, above);
    }
    let repository = above;
    const gitName = entries.find((entry) => isGitName(entry.name))?.name;
    if (folder === "") {
      ownGitName = gitName;
    } else if (gitName !== undefined && !isInside(folder, ".nido")) {
      repository = folder;
      list.repositories.push({
        path: folder,
        choice: settings.repositories.get(folder) ?? "own-git",
      });
      const decision = decide(folder, { kind: "directory" }, repository);
      if (decision.action === "skip") {
        list.skipped.set(folder, decision.rule);
        return;
      }
    }
    // Git can't start in a folder it can't enter. From outside, it can report a permission error
    // for `.gitignore` even when the file doesn't exist.
    if (!(await run(() => fs.canEnter(absolute(folder))))) return keepFolder(folder, above);
    if (await hasUnreadableIgnoreFile(folder, entries, repository)) {
      return keepFolder(folder, above, folder === "" ? ".gitignore" : `${folder}/.gitignore`);
    }
    await Promise.all(
      entries.map(async ({ name, kind }) => {
        const path = folder === "" ? name : `${folder}/${name}`;
        const inside = all || named?.has(path) === true;
        if (inside || aboveNamed.has(path)) await visit(path, kind, inside, repository);
      }),
    );
  }

  function keepFolder(folder: string, repository: string | null, cause?: string) {
    found.set(folder, { kind: "directory", facts: null, problem: "unreadable", cause, repository });
    if (!hasPrivateItems) return;
    if (isInside(folder, RECORDS_FOLDER)) list.privateRecords.add(folder);
    else if (folder === "" || isInside(RECORDS_FOLDER, folder)) {
      list.privateRecords.add(RECORDS_FOLDER);
    }
  }

  /** Check before running Git so an unreadable `.gitignore` affects only its own folder. */
  async function hasUnreadableIgnoreFile(
    folder: string,
    entries: FileSystemName[],
    repository: string | null,
  ): Promise<boolean> {
    const rulesCount = settings.excludeGitIgnored || repository !== null;
    if (!rulesCount || isInside(folder, ".nido")) return false;
    // Git reads ignore rules only from regular files, never through symlinks.
    const hasFile = entries.some(({ name, kind }) => name === ".gitignore" && kind === "file");
    return hasFile && !(await run(() => fs.isReadable(join(absolute(folder), ".gitignore"))));
  }

  async function visit(
    path: string,
    listedKind: FileSystemName["kind"],
    all: boolean,
    repository: string | null,
  ): Promise<void> {
    const kind = listedKind === "other" ? "file" : listedKind;
    const decision = decide(path, { kind }, repository);
    if (decision.action === "skip") {
      list.skipped.set(path, decision.rule);
      return;
    }
    if (kind === "directory") return walkFolder(path, all, repository);
    // A file above a named path isn't named itself.
    if (!all) return;
    let details: FileSystemDetails | null;
    try {
      details = await run(() => fs.describe(absolute(path)));
    } catch {
      if (hasPrivateItems && isInside(path, RECORDS_FOLDER)) list.privateRecords.add(path);
      found.set(path, { kind, facts: null, problem: "unreadable", repository });
      return;
    }
    if (details === null) return warnIfUnstorable(path);
    // It became a folder since the listing.
    if (details.kind === "directory") return walkFolder(path, all, repository);
    const facts = fileFacts(details);
    if (facts === null) {
      found.set(path, { kind, facts, problem: "unsupported-kind", repository });
      return;
    }
    if (hasPrivateItems && (await isPrivateRecord(path, facts.kind))) list.privateRecords.add(path);
    found.set(path, { kind: facts.kind, facts, repository });
  }

  /** Linked, unreadable, or malformed records might name device-only items. */
  async function isPrivateRecord(path: string, kind: FileFacts["kind"]): Promise<boolean> {
    if (!isInside(path, RECORDS_FOLDER)) return false;
    if (kind === "symlink") return true;
    if (!path.endsWith(".json")) return false;
    try {
      const text = await run(() => fs.readText(absolute(path)));
      const record = RecordPathSchema.parse(JSON.parse(text));
      return settings.deviceOnlyFolders.some((folder) => isInside(record.path, folder));
    } catch {
      return true;
    }
  }

  await walkFolder("", named === undefined, null);
  const entries = [...found].sort(([a], [b]) => byText(a, b));
  const paths = entries.map(([path]) => path);

  const byRepository = Map.groupBy(
    paths.filter((path) => path !== ""),
    (path) => found.get(path)?.repository ?? null,
  );
  const repositoryIgnored = new Set<string>();
  for (const [repository, inside] of byRepository) {
    if (repository === null) continue;
    const relative = inside
      .filter((path) => path !== repository)
      .map((path) => path.slice(repository.length + 1));
    for (const path of await isIgnored(absolute(repository), relative)) {
      repositoryIgnored.add(`${repository}/${path}`);
    }
  }

  const gitIgnored = settings.excludeGitIgnored
    ? await isIgnored(
        nestRoot,
        paths.filter(
          (path) => path !== "" && !isInside(path, ".nido") && !repositoryIgnored.has(path),
        ),
      )
    : new Set<string>();
  /** Null if Git couldn't list tracked files in the Nest's repository. */
  let tracked: Set<string> | null = new Set<string>();
  if (gitIgnored.size > 0 && ownGitName !== undefined) {
    try {
      tracked = await input.trackedIgnored(nestRoot, ownGitName);
    } catch (error) {
      if (!(error instanceof GitCommandError)) throw error;
      tracked = null;
      warn(ownGitName, "tracked-files-unknown");
    }
  }
  const trackedFolders = new Set([...(tracked ?? [])].flatMap(foldersAbove));

  const toSave: { path: string; facts: FileFacts; history: HistoryKind }[] = [];
  for (const [path, { kind, facts, problem, cause, repository }] of entries) {
    const about = { kind, size: facts?.size, repositoryIgnored: repositoryIgnored.has(path) };
    const isTracked = tracked?.has(path) || trackedFolders.has(path);
    const decision = decide(
      path,
      { ...about, gitIgnored: gitIgnored.has(path) && !isTracked },
      repository,
    );
    if (decision.action === "skip") {
      const mayBeTracked =
        decision.rule === "git-ignored" &&
        tracked === null &&
        decide(path, about, repository).action !== "skip";
      if (mayBeTracked && kind === "directory") list.keepFolders.push(path);
      else if (mayBeTracked && lastVersion?.has(path)) list.keepPaths.add(path);
      else list.skipped.set(path, decision.rule);
    } else if (decision.action === "enter") {
      list.keepFolders.push(path);
      warn(cause ?? (path === "" ? "." : path), "unreadable");
    } else if (facts !== null) {
      toSave.push({ path, facts, history: decision.history });
    } else if (problem !== undefined) {
      if (problem === "unreadable") list.keepPaths.add(path);
      warn(path, problem);
    }
  }

  const readable = await Promise.all(
    toSave.map(
      ({ path, facts }) =>
        facts.kind === "symlink" ||
        sameFileFacts(lastVersion?.get(path) ?? null, facts) ||
        run(() => fs.isReadable(absolute(path))),
    ),
  );
  for (const [index, { path, facts, history }] of toSave.entries()) {
    if (readable[index]) {
      (history === "main" ? list.main : list.deviceOnly).set(path, facts);
    } else {
      list.keepPaths.add(path);
      warn(path, "unreadable");
    }
  }

  for (const folder of settings.deviceOnlyFolders) {
    if (await isMissingExactly(fs, nestRoot, folder)) warn(folder, "device-only-folder-missing");
  }
  list.repositories.sort((a, b) => byText(a.path, b.path));
  list.warnings.sort((a, b) => byText(a.path, b.path));
  return list;
}

function foldersAbove(path: string): string[] {
  const names = path.split("/");
  return names.slice(1).map((_, index) => names.slice(0, index + 1).join("/"));
}

/** The first private folder that isn't in the Nest by exactly its name, or null. */
export async function missingFolder(
  nestRoot: string,
  { deviceOnlyFolders }: Pick<VersionHistorySettings, "deviceOnlyFolders">,
): Promise<string | null> {
  for (const folder of deviceOnlyFolders) {
    if (await isMissingExactly(nodeSaveFileSystem, nestRoot, folder)) return folder;
  }
  return null;
}

/**
 * Check each name exactly. A case-insensitive file system can find "Journal" for "journal",
 * but the device-only rule would miss it and send its files to the main history.
 */
async function isMissingExactly(
  fs: SaveFileSystem,
  nestRoot: string,
  path: string,
): Promise<boolean> {
  let folder = nestRoot;
  for (const name of path.split("/")) {
    try {
      const entries = await fs.readEntries(folder);
      if (!entries.some((entry) => entry.name === name)) return true;
    } catch (error) {
      // A folder that can't be listed has its own warning.
      return isMissingPathError(error);
    }
    folder = join(folder, name);
  }
  return false;
}

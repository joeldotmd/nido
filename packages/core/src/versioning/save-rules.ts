/**
 * What a version leaves out, and which history each file goes to. `nest-exclusions.ts` owns the
 * names of `.nido`, `.git` and Nido's temporary files.
 */
import { posix } from "node:path";
import { pathAndAncestors } from "../content/hidden-rules.js";
import { isGitPath, isNidoName, isNidoTempName } from "../filesystem/nest-exclusions.js";
import type { VersionHistorySettings } from "./version-history-settings.js";

/** The rule that left a path out of a version. */
export type SkipRule =
  | "temporary"
  | "git-folder"
  | "nido-internal"
  | "repository"
  | "repository-ignored"
  | "excluded-pattern"
  | "git-ignored"
  | "size-limit";

/** The device-only history never leaves this device. */
export type HistoryKind = "main" | "device-only";

export type PathFacts = {
  kind: "file" | "symlink" | "directory";
  /** In bytes. Only files have one. */
  size?: number;
  /** A `.gitignore` in the Nest lists the path, and the Nest's own repository doesn't track it. */
  gitIgnored?: boolean;
  /** The containing repository's `.gitignore` rules match this path. */
  repositoryIgnored?: boolean;
};

export type PathDecision =
  | { action: "save"; history: HistoryKind }
  /** A folder to look inside. Folders themselves aren't saved. */
  | { action: "enter" }
  | { action: "skip"; rule: SkipRule };

export type RulesContext = {
  /** The Nest paths of the repositories that can hold the path. */
  repositories: readonly string[];
  /** Set when the folders above the path were already checked against the patterns. */
  foldersChecked?: boolean;
  /** Private ID records under `.nido/content/`. A folder marks every record inside it as private. */
  privateRecords?: ReadonlySet<string>;
};

/** The path and the folders above it, the top one first. */
export function pathAndFolders(path: string): string[] {
  return pathAndAncestors(path.split("/"));
}

/** Whether a Nest path is one of `folders` or something inside one. */
export function isInsideAny(path: string, folders: ReadonlySet<string>): boolean {
  return pathAndFolders(path).some((candidate) => folders.has(candidate));
}

/** Whether a Nest path is `folder` or something inside it. */
export function isInside(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

export const RECORDS_FOLDER = ".nido/content";
const NEST_RECORD = ".nido/nest.json";
const AUDIT_FOLDER = ".nido/audit";
const BRAIN_FOLDER = ".nido/brain";

function isSavedNidoPath(path: string, settings: VersionHistorySettings): boolean {
  return (
    path === NEST_RECORD ||
    isInside(path, RECORDS_FOLDER) ||
    isInside(path, AUDIT_FOLDER) ||
    settings.brainFolders.some((name) => isInside(path, `${BRAIN_FOLDER}/${name}`))
  );
}

/**
 * Choose a history for each saved path. The activity log and ID records contain file names.
 * If any folder is device-only, keep the entire log and that folder's ID records on this device.
 */
export function historyOf(
  path: string,
  settings: VersionHistorySettings,
  privateRecords: ReadonlySet<string> = new Set(),
): HistoryKind {
  const deviceOnly = isInside(path, ".nido")
    ? isInside(path, BRAIN_FOLDER) ||
      isInsideAny(path, privateRecords) ||
      (isInside(path, AUDIT_FOLDER) && settings.deviceOnlyFolders.length > 0)
    : settings.deviceOnlyFolders.some((folder) => isInside(path, folder));
  return deviceOnly ? "device-only" : "main";
}

/** Apply the first matching save rule to a Nest path. */
export function classifyPath(
  path: string,
  facts: PathFacts,
  settings: VersionHistorySettings,
  context: RulesContext,
): PathDecision {
  const names = path.split("/");
  const isFolder = facts.kind === "directory";
  const inNido = isNidoName(names[0] ?? "");
  const skip = (rule: SkipRule): PathDecision => ({ action: "skip", rule });
  const save = (): PathDecision =>
    isFolder
      ? { action: "enter" }
      : { action: "save", history: historyOf(path, settings, context.privateRecords) };

  // Moves write `<id>.json.tmp` in `.nido/`, so any name with that ending is temporary there.
  if (names.some((name) => isNidoTempName(name) || (inNido && /\.tmp$/iu.test(name)))) {
    return skip("temporary");
  }
  if (isGitPath(path)) return skip("git-folder");

  // The rules below don't apply to Nido's own records.
  if (inNido) {
    if (isSavedNidoPath(path, settings)) return save();
    return isFolder && (path === ".nido" || path === BRAIN_FOLDER) ? save() : skip("nido-internal");
  }

  const inUnsavedRepository = context.repositories.some(
    (repository) =>
      isInside(path, repository) && settings.repositories.get(repository) !== "save-files",
  );
  if (inUnsavedRepository) return skip("repository");
  if (facts.repositoryIgnored) return skip("repository-ignored");

  const candidates = context.foldersChecked ? [path] : pathAndAncestors(names);
  const isExcluded = settings.excludePatterns.some((pattern) =>
    candidates.some((candidate) => posix.matchesGlob(candidate, pattern)),
  );
  if (isExcluded) return skip("excluded-pattern");
  if (settings.excludeGitIgnored && facts.gitIgnored) return skip("git-ignored");
  if (settings.sizeLimitBytes !== null && (facts.size ?? 0) > settings.sizeLimitBytes) {
    return skip("size-limit");
  }
  return save();
}

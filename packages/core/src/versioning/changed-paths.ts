/** Which paths a limited save looks at, from the activity log's new lines. */
import type { CatalogEvent } from "../content/catalog-types.js";
import { openHistoryTail, type HistoryPlace } from "../content/history-tail.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isGitName } from "../filesystem/nest-exclusions.js";
import { GitCommandError } from "../git/git-errors.js";
import type { GitRunner } from "../git/git-runner.js";
import { gitIgnoreCheck, trackedIgnoredFiles } from "./git-ignore-check.js";
import { saveRulesMark, type HistoryState } from "./history-state.js";
import { classifyPath, RECORDS_FOLDER } from "./save-rules.js";
import type { VersionHistorySettings } from "./version-history-settings.js";

/** With more changed paths, looking at the whole Nest is simpler and not much slower. */
export const LIMITED_SAVE_MAX_PATHS = 300;

/** The log doesn't mention Nido's own records, so every limited save looks at them. */
export const RECORD_PATHS: readonly string[] = [".nido/nest.json", RECORDS_FOLDER, ".nido/audit"];

export type ChangedPaths =
  | { kind: "whole" }
  /** `place` is where the log ended. Store it once these paths are saved. */
  | { kind: "limited"; paths: string[]; place: HistoryPlace };

/** What changed since the last save. Paths that no version contains aren't listed. */
export async function changedPaths(input: {
  git: GitRunner;
  /** One of Nido's histories, for Git's ignore check. */
  gitDir: string;
  nestRoot: string;
  settings: VersionHistorySettings;
  state: HistoryState | null;
}): Promise<ChangedPaths> {
  const { nestRoot, settings, state } = input;
  if (!state?.log || state.rules !== saveRulesMark(settings)) return { kind: "whole" };
  const tail = await openHistoryTail(nestRoot, state.log);
  const events = await tail.read().catch(() => "reset" as const);
  if (events === "reset") return { kind: "whole" };

  const isLeftOut = leftOutCheck(settings, state.repositories);
  // Its rules also change when it becomes a folder or stops being one. Such a line stands for the
  // folder's `page.md`, so `eventPaths` doesn't name it.
  const isIgnoreFile = (path: string | undefined) =>
    path !== undefined && nameOf(path) === ".gitignore" && !isLeftOut(path);
  if (events.some(({ path, fromPath }) => isIgnoreFile(path) || isIgnoreFile(fromPath))) {
    return { kind: "whole" };
  }
  const paths = new Set<string>();
  for (const path of events.flatMap(eventPaths)) {
    const folder = folderOf(path);
    const name = nameOf(path);
    if (isGitName(name)) {
      // A repository came or went, which decides whether everything around it is saved.
      const others = state.repositories.filter((repository) => repository !== folder);
      if (folder === "" || !leftOutCheck(settings, others)(folder)) return { kind: "whole" };
    } else if (!isLeftOut(path)) {
      paths.add(path);
    }
  }
  const counted = await withoutIgnored(input, [...paths]);
  if (counted.length > LIMITED_SAVE_MAX_PATHS) return { kind: "whole" };
  return { kind: "limited", paths: counted, place: tail.place() };
}

/**
 * The files a line of the log is about, at their old and new place. A folder that may never have
 * been a file isn't named itself, because that would also take away what's inside.
 */
export function eventPaths({ type, kind, path, fromPath }: CatalogEvent): string[] {
  const isPageFile = kind === "page" && path !== undefined && isMarkdown(path);
  return [path, fromPath].flatMap((item) => {
    if (item === undefined) return [];
    if ((kind !== "page" && kind !== "container") || isGitName(nameOf(item))) return [item];
    // A folder's line stands for its `page.md`. What else is inside has lines of its own.
    if (item === ".") return ["page.md"];
    const page = `${item}/page.md`;
    // `kind` is what it is now. A Page that's a file may have been another file before, and an
    // updated folder may have been a file.
    const canBeFile = kind === "page" ? isPageFile || isMarkdown(item) : type === "updated";
    return canBeFile ? [item, page] : [page];
  });
}

const isMarkdown = (path: string) => path.toLowerCase().endsWith(".md");
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/** Checks each folder once, because an installed package can bring thousands of paths. */
function leftOutCheck(
  settings: VersionHistorySettings,
  repositories: readonly string[],
): (path: string) => boolean {
  const folders = new Map<string, boolean>([["", false]]);
  const isSkipped = (path: string, kind: "file" | "directory") =>
    classifyPath(path, { kind }, settings, { repositories, foldersChecked: true }).action ===
    "skip";
  const isFolderLeftOut = (folder: string): boolean => {
    const known = folders.get(folder);
    if (known !== undefined) return known;
    const result = isFolderLeftOut(folderOf(folder)) || isSkipped(folder, "directory");
    folders.set(folder, result);
    return result;
  };
  return (path) => isFolderLeftOut(folderOf(path)) || isSkipped(path, "file");
}

/** Counts every path when Git can't tell. The save itself then leaves out what's ignored. */
async function withoutIgnored(
  { git, gitDir, nestRoot, settings }: Parameters<typeof changedPaths>[0],
  paths: string[],
): Promise<string[]> {
  if (!settings.excludeGitIgnored) return paths;
  try {
    const ignored = await gitIgnoreCheck(git, gitDir)(nestRoot, paths);
    if (ignored.size === 0) return paths;
    const names = await nodeFileSystem.readdir(nestRoot);
    const gitName = names.find((name) => isGitName(name));
    const tracked =
      gitName === undefined ? null : await trackedIgnoredFiles(git, nestRoot, gitName);
    return paths.filter((path) => !ignored.has(path) || tracked?.has(path) === true);
  } catch (error) {
    if (error instanceof GitCommandError) return paths;
    throw error;
  }
}

/** Where the log ends now. A whole save goes on from there next time. */
export async function activityLogEnd(nestRoot: string): Promise<HistoryPlace> {
  return (await openHistoryTail(nestRoot)).place();
}

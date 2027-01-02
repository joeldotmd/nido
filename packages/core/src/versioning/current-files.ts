/** What a save would take or leave out now. It works without access to the histories. */
import { withEmptyGitFolder } from "../content/empty-git-folder.js";
import { findGitProgram } from "../git/git-program.js";
import { createGitRunner } from "../git/git-runner.js";
import { gitIgnoreCheck, ignoreFileOf, trackedIgnoredFiles } from "./git-ignore-check.js";
import { buildSaveFileList, countFiles, type SaveFileList } from "./save-file-list.js";
import { isInside } from "./save-rules.js";
import type { VersionHistorySettings } from "./version-history-settings.js";

const isPage = (path: string) => path.toLowerCase().endsWith(".md");

/** The Pages that a `.gitignore` leaves out, from what a save skipped. */
export function excludedPages(skipped: SaveFileList["skipped"]): string[] {
  return [...skipped].flatMap(([path, rule]) =>
    (rule === "git-ignored" || rule === "repository-ignored") && isPage(path) ? [path] : [],
  );
}

type CurrentFiles = { list: SaveFileList; sourceOf: ReturnType<typeof ignoreFileOf> };

/** Asks Git as a save does, with an empty Git folder in place of the history. */
async function withCurrentFiles<T>(
  nestRoot: string,
  settings: VersionHistorySettings,
  use: (files: CurrentFiles) => Promise<T> | T,
): Promise<T> {
  const git = createGitRunner({ program: await findGitProgram() });
  return withEmptyGitFolder(async (gitDir) => {
    const list = await buildSaveFileList({
      nestRoot,
      settings,
      isIgnored: gitIgnoreCheck(git, gitDir),
      trackedIgnored: (root, gitName) => trackedIgnoredFiles(git, root, gitName),
    });
    return use({ list, sourceOf: ignoreFileOf(git, gitDir) });
  });
}

/** How many files the first version would have, and their size before compression. */
export function measureFirstVersion(
  nestRoot: string,
  settings: VersionHistorySettings,
): Promise<{ files: number; bytes: number }> {
  return withCurrentFiles(nestRoot, settings, ({ list }) => countFiles(list.main, list.deviceOnly));
}

/** The Nest paths of the files that a save would take now, also those in private folders. */
export function listCurrentFiles(
  nestRoot: string,
  settings: VersionHistorySettings,
): Promise<string[]> {
  return withCurrentFiles(nestRoot, settings, ({ list }) => [
    ...list.main.keys(),
    ...list.deviceOnly.keys(),
  ]);
}

/** The Pages that a `.gitignore` leaves out, by that file. Both are Nest paths, in path order. */
export function listExcludedPages(
  nestRoot: string,
  settings: VersionHistorySettings,
): Promise<Map<string, string[]>> {
  return withCurrentFiles(nestRoot, settings, async ({ list, sourceOf }) => {
    // The rules in a repository are only asked for inside it, as the save does.
    const repositoryOf = (path: string) =>
      list.skipped.get(path) === "repository-ignored"
        ? (list.repositories.findLast((repository) => isInside(path, repository.path))?.path ?? "")
        : "";
    const found: { page: string; source: string }[] = [];
    for (const [repository, pages] of Map.groupBy(excludedPages(list.skipped), repositoryOf)) {
      for (const [page, source] of await sourceOf(nestRoot, repository, pages)) {
        found.push({ page, source });
      }
    }
    found.sort((a, b) => compare(a.source, b.source) || compare(a.page, b.page));
    const groups = Map.groupBy(found, ({ source }) => source);
    return new Map([...groups].map(([source, all]) => [source, all.map(({ page }) => page)]));
  });
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

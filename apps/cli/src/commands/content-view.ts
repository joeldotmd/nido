import { relative, sep } from "node:path";
import {
  defaultSettings,
  findNidoNestRoot,
  hiddenRulesFromSettings,
  hidePatternProblem,
  readSettings,
  resolveHomePath,
  type HiddenRules,
  type ItemType,
  type NidoSettings,
  type PageSortOrder,
  type SortOrder,
} from "@nido/core";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { warning } from "../ui/style.js";

/** The hidden-file flags. A flag left out uses the setting. */
export type HiddenFlags = {
  hideDotfiles?: boolean;
  hideGitIgnored?: boolean;
  /** Patterns added to `files.hide` for this command. */
  hide?: string[];
  /** The peek: show everything the rules hide. */
  showHidden?: boolean;
};

/** The flags of `list`, `tree` and `find`: the hidden-file flags and `--type`. */
export type ViewFlags = HiddenFlags & {
  /** Only items of these types; all when left out. */
  types?: ItemType[];
};

/** `--pages-only` on `pages` and `list`: only Nido Pages, and in `list` the folders above them. */
export type PagesOnlyFlag = {
  pagesOnly?: boolean;
};

export type ContentView = {
  hidden: HiddenRules;
  /** `explorer.sortOrder`. */
  sortOrder: SortOrder;
  /** `pages.sortOrder`, for the Pages list. */
  pagesSortOrder: PageSortOrder;
  /** From `--type`; every type when empty. */
  types: ItemType[];
};

/**
 * settings.json's first problem as a warning: Core's own "Unable to …" message as it is, or a
 * parse problem after "Unable to use settings.json:", with the command that checks the file.
 */
export function settingsProblemMessage(problem: string): string {
  if (problem.startsWith("Unable to ")) return problem;
  // "settings.json isn't a regular file." reads "… settings.json: it isn't a regular file".
  const reason = problem
    .replace(/\.$/, "")
    .replace(/^settings\.json /, "it ")
    .replace(/^./, (letter) => letter.toLowerCase());
  return `Unable to use settings.json: ${reason}. Run \`nido settings validate\` to check it.`;
}

/** Shows why the settings couldn't be read, while the command goes on with the defaults. */
export type ViewWarning = (message: string) => void;

/**
 * A `ViewWarning` that prints in yellow on stderr, so piped output stays clean.
 */
export function warnOnStderr(iconMode: CliIconMode = "auto"): ViewWarning {
  return (message) => console.error(warning(iconValue(getCliIcons(iconMode).warning, message)));
}

/**
 * The settings for the `cli` client, or the defaults when no Home is set up, the saved one can't
 * be found, or its settings.json can't be used; for the last two, `warn` says why, as Core words
 * it (`savedHomeMissingMessage`, settings.json's first issue).
 */
export async function cliSettings(
  env: Readonly<Record<string, string | undefined>>,
  warn?: ViewWarning,
): Promise<NidoSettings> {
  // Listing works in any folder, so a missing saved Home must not block it.
  const homePath = await resolveHomePath({ env }).catch((error: unknown) => {
    warn?.(error instanceof Error ? error.message : String(error));
    return null;
  });
  if (!homePath) return defaultSettings();
  const snapshot = await readSettings(homePath, { client: "cli" });
  // A file that can't be used says its first issue; a usable one, its first error, whose value
  // falls back to the default.
  const problem =
    snapshot.status === "invalid"
      ? snapshot.issues[0]
      : snapshot.issues.find((issue) => issue.severity === "error");
  if (problem) warn?.(settingsProblemMessage(problem.message));
  return snapshot.values;
}

/** `rootPath`'s path inside the Nest at `nestRoot`, with `/` between folders; `.` for its top. */
export function pathInNest(nestRoot: string, rootPath: string): string {
  return relative(nestRoot, rootPath).split(sep).join("/") || ".";
}

/** `rootPath`'s path inside its Nest, which `files.hide` patterns are relative to. */
async function nestRelativeBase(rootPath: string): Promise<string | undefined> {
  const nestRoot = await findNidoNestRoot(rootPath);
  return nestRoot ? pathInNest(nestRoot, rootPath) : undefined;
}

/**
 * How `list` and `tree` show a folder from `rootPath`: the CLI's settings, with this command's
 * flags over them. `warn` hears why the settings couldn't be read.
 */
export async function contentView(
  rootPath: string,
  flags: ViewFlags,
  env: Readonly<Record<string, string | undefined>>,
  warn?: ViewWarning,
): Promise<ContentView> {
  for (const pattern of flags.hide ?? []) {
    const problem = hidePatternProblem(pattern);
    if (problem) throw new Error(`--hide: Pattern "${pattern}" ${problem}.`);
  }
  const settings = await cliSettings(env, warn);
  const base = await nestRelativeBase(rootPath);
  return {
    hidden: {
      ...hiddenRulesFromSettings(
        {
          "files.hideDotfiles": flags.hideDotfiles ?? settings["files.hideDotfiles"],
          "files.hideGitIgnored": flags.hideGitIgnored ?? settings["files.hideGitIgnored"],
          "files.hide": [...settings["files.hide"], ...(flags.hide ?? [])],
        },
        { showHidden: flags.showHidden ?? false },
      ),
      ...(base && { base }),
    },
    sortOrder: settings["explorer.sortOrder"],
    pagesSortOrder: settings["pages.sortOrder"],
    types: flags.types ?? [],
  };
}

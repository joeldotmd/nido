import { posix } from "node:path";
import {
  ContentInspectError,
  listContentWithHidden,
  pageFolders,
  readNestCatalog,
} from "@nido/core";
import { formatDiscoveryEntryList, type CliPlatform } from "./content-format.js";
import { requireNestRoot } from "./content-catalog.js";
import {
  contentView,
  pathInNest,
  warnOnStderr,
  type ContentView,
  type PagesOnlyFlag,
  type ViewFlags,
} from "./content-view.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger } from "../ui/style.js";

export type ContentListCommandDeps = {
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
  /** The hidden-file rules and sort order to list with. Without it, Core's defaults. */
  view?: () => Promise<ContentView>;
  /** Only the Nido Pages and the folders with one below. Needs `rootPath` inside a Nest. */
  pagesOnly?: boolean;
  list?: typeof listContentWithHidden;
};

/** Whether a path from `rootPath` is in the Nest's Pages-only listing. */
async function pagesOnlyFilter(rootPath: string): Promise<(path: string) => boolean> {
  const nestRoot = await requireNestRoot(rootPath);
  const pages = await pageFolders(nestRoot, await readNestCatalog(nestRoot));
  const base = pathInNest(nestRoot, rootPath);
  return (path) => pages.has(base === "." ? path : posix.join(base, path));
}

export async function runContentListCommand(
  inputPath: string,
  deps: ContentListCommandDeps,
): Promise<boolean> {
  try {
    const list = deps.list ?? listContentWithHidden;
    const only = deps.pagesOnly ? await pagesOnlyFilter(deps.rootPath) : undefined;
    const { entries } = await list(deps.rootPath, inputPath, await deps.view?.(), only);
    for (const line of formatDiscoveryEntryList(
      entries.map(({ entry }) => entry),
      deps.platform,
      deps.iconMode,
      entries.map(({ hidden }) => hidden),
    )) {
      deps.print(line);
    }
    return true;
  } catch (error) {
    const message =
      error instanceof ContentInspectError || error instanceof Error
        ? error.message
        : "Unknown content list error";
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, `Content list failed: ${message}`)),
    );
    return false;
  }
}

export async function contentList(
  inputPath: string,
  iconMode: CliIconMode = "auto",
  flags: ViewFlags & PagesOnlyFlag = {},
): Promise<void> {
  const rootPath = process.cwd();
  const success = await runContentListCommand(inputPath, {
    rootPath,
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
    view: () => contentView(rootPath, flags, process.env, warnOnStderr(iconMode)),
    pagesOnly: flags.pagesOnly,
  });
  if (!success) process.exitCode = 1;
}

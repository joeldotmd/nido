import { ContentInspectError, listAction, runAction, type listContentWithHidden } from "@nido/core";
import { formatDiscoveryEntryList, type CliPlatform } from "./content-format.js";
import { requireNestRoot } from "./content-catalog.js";
import {
  contentView,
  warnOnStderr,
  type ContentView,
  type PagesOnlyFlag,
  type ViewFlags,
} from "./content-view.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { resultsOutput } from "../ui/results-output.js";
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

export async function runContentListCommand(
  inputPath: string,
  deps: ContentListCommandDeps,
): Promise<boolean> {
  try {
    const { rootPath, pagesOnly } = deps;
    const nestRoot = pagesOnly ? await requireNestRoot(rootPath) : undefined;
    const view = await deps.view?.();
    const { entries } = deps.list
      ? await deps.list(rootPath, inputPath, view)
      : await runAction(
          listAction,
          { path: inputPath, types: view?.types, pagesOnly },
          { folder: rootPath, nestRoot, hidden: view?.hidden, sortOrder: view?.sortOrder },
        );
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
    print: resultsOutput(iconMode).print,
    printError: (line) => console.error(line),
    iconMode,
    view: () => contentView(rootPath, flags, process.env, warnOnStderr(iconMode)),
    pagesOnly: flags.pagesOnly,
  });
  if (!success) process.exitCode = 1;
}

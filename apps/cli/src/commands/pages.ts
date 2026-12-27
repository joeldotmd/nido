import { listPagesByFolder, nestDisplayName, pageFolders, readNestCatalog } from "@nido/core";
import { requireNestRoot } from "./content-catalog.js";
import {
  contentView,
  warnOnStderr,
  type ContentView,
  type HiddenFlags,
  type PagesOnlyFlag,
} from "./content-view.js";
import { formatPageGroups } from "./item-format.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger } from "../ui/style.js";

export type PagesCommandDeps = {
  /** A folder inside the Nest whose Pages are listed. */
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  iconMode?: CliIconMode;
  /** The hidden-file rules and sort orders for `nestRoot`. Without them, Core's defaults. */
  view?: (nestRoot: string) => Promise<ContentView>;
  /** Only the Nido pages, a Collection's one-file items included. */
  pagesOnly?: boolean;
};

export async function runPagesCommand(deps: PagesCommandDeps): Promise<boolean> {
  try {
    const nestRoot = await requireNestRoot(deps.rootPath);
    const view = await deps.view?.(nestRoot);
    const catalog = await readNestCatalog(nestRoot);
    const groups = await listPagesByFolder(nestRoot, {
      catalog,
      ...(view && { hidden: view.hidden, sortOrder: view.pagesSortOrder }),
      ...(deps.pagesOnly && { pagesOnly: await pageFolders(nestRoot, catalog) }),
      nestName: await nestDisplayName({ rootPath: nestRoot }),
    });
    for (const line of formatPageGroups(groups, deps.iconMode)) deps.print(line);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown pages error";
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, `Pages failed: ${message}`)),
    );
    return false;
  }
}

export async function pages(
  iconMode: CliIconMode = "auto",
  flags: HiddenFlags & PagesOnlyFlag = {},
): Promise<void> {
  const success = await runPagesCommand({
    rootPath: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
    view: (nestRoot) => contentView(nestRoot, flags, process.env, warnOnStderr(iconMode)),
    pagesOnly: flags.pagesOnly,
  });
  if (!success) process.exitCode = 1;
}

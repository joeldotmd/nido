import { findAction, runAction } from "@nido/core";
import { requireNestRoot } from "./content-catalog.js";
import type { CliPlatform } from "./content-format.js";
import { contentView, warnOnStderr, type ContentView, type ViewFlags } from "./content-view.js";
import { formatNameSearch } from "./item-format.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger } from "../ui/style.js";

export type FindCommandDeps = {
  /** A folder inside the Nest that is searched. */
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
  /** The hidden-file rules and sort orders for `nestRoot`. Without them, Core's defaults. */
  view?: (nestRoot: string) => Promise<ContentView>;
};

/** The whole Nest's items whose names contain `name`, as the sidebar's name filter finds them. */
export async function runFindCommand(name: string, deps: FindCommandDeps): Promise<boolean> {
  try {
    const nestRoot = await requireNestRoot(deps.rootPath);
    const view = await deps.view?.(nestRoot);
    const result = await runAction(
      findAction,
      { name, types: view?.types },
      { folder: deps.rootPath, nestRoot, hidden: view?.hidden, sortOrder: view?.sortOrder },
    );
    for (const line of formatNameSearch(result, deps.iconMode, deps.platform)) deps.print(line);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown find error";
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, `Find failed: ${message}`)),
    );
    return false;
  }
}

export async function find(
  name: string,
  iconMode: CliIconMode = "auto",
  flags: ViewFlags = {},
): Promise<void> {
  const success = await runFindCommand(name, {
    rootPath: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
    view: (nestRoot) => contentView(nestRoot, flags, process.env, warnOnStderr(iconMode)),
  });
  if (!success) process.exitCode = 1;
}

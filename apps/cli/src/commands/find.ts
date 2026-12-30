import {
  ContentInspectError,
  fileErrorCode,
  findAction,
  findNidoNestRoot,
  isPermissionError,
  PathPatternError,
  plainFileErrorReason,
  runAction,
} from "@nido/core";
import type { CliPlatform } from "./content-format.js";
import { contentView, warnOnStderr, type ContentView, type ViewFlags } from "./content-view.js";
import { formatNameSearch } from "./item-format.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger } from "../ui/style.js";

export type FindCommandDeps = {
  /** Search the whole Nest if this folder belongs to one. Otherwise, search from here. */
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
  /**
   * Without a view, Core uses its default visibility and sort order.
   * Command flags override the defaults passed to `view` outside a Nest.
   */
  view?: (searchRoot: string, flags: ViewFlags) => Promise<ContentView>;
};

export const OUTSIDE_NEST_FLAGS: ViewFlags = { hideGitIgnored: true };

/** Only `*` signals a pattern, so brackets in names like `[draft]` match literally. */
export function nameOrPattern(name: string): { name: string } | { pattern: string } {
  return name.includes("*") ? { pattern: name } : { name };
}

export async function runFindCommand(name: string, deps: FindCommandDeps): Promise<boolean> {
  let nestRoot: string | undefined;
  try {
    nestRoot = (await findNidoNestRoot(deps.rootPath)) ?? undefined;
    const view = await deps.view?.(
      nestRoot ?? deps.rootPath,
      nestRoot === undefined ? OUTSIDE_NEST_FLAGS : {},
    );
    const result = await runAction(
      findAction,
      { ...nameOrPattern(name), types: view?.types },
      { folder: deps.rootPath, nestRoot, hidden: view?.hidden, sortOrder: view?.sortOrder },
    );
    for (const line of formatNameSearch(result, deps.iconMode, deps.platform)) deps.print(line);
    return true;
  } catch (error) {
    const message = findErrorMessage(error, nestRoot === undefined);
    deps.printError(danger(iconValue(getCliIcons(deps.iconMode).warning, message)));
    return false;
  }
}

export function findErrorMessage(error: unknown, outsideNest: boolean): string {
  if (error instanceof PathPatternError || error instanceof ContentInspectError) {
    return error.message;
  }
  if (outsideNest && isPermissionError(error)) {
    return "Unable to search this folder: permission denied.";
  }
  if (fileErrorCode(error) !== undefined) return `Find failed: ${plainFileErrorReason(error)}`;
  return `Find failed: ${error instanceof Error ? error.message : "Unknown find error"}`;
}

export function processFindDeps(iconMode: CliIconMode, flags: ViewFlags) {
  const { print, closed } = resultsOutput(iconMode);
  return {
    rootPath: process.cwd(),
    print,
    signal: closed,
    printError: (line) => console.error(line),
    iconMode,
    view: (searchRoot, defaults) =>
      contentView(searchRoot, { ...defaults, ...flags }, process.env, warnOnStderr(iconMode)),
  } satisfies FindCommandDeps & { signal: AbortSignal };
}

export async function find(
  name: string,
  iconMode: CliIconMode = "auto",
  flags: ViewFlags = {},
): Promise<void> {
  const success = await runFindCommand(name, processFindDeps(iconMode, flags));
  if (!success) process.exitCode = 1;
}

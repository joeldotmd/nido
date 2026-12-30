import { projectsAction, runAction } from "@nido/core";
import { requireNestRoot } from "./content-catalog.js";
import { formatProjectList } from "./content-format.js";
import { contentView, warnOnStderr, type ContentView, type HiddenFlags } from "./content-view.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger } from "../ui/style.js";

export type ProjectsCommandDeps = {
  /** A folder inside the Nest whose Projects are listed. */
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  iconMode?: CliIconMode;
  /** Prints the hidden group after the listed Projects. */
  showHidden?: boolean;
  /** The hidden-file rules for `nestRoot`. Without them, Core's defaults. */
  view?: (nestRoot: string) => Promise<ContentView>;
};

export async function runProjectsCommand(deps: ProjectsCommandDeps): Promise<boolean> {
  try {
    const nestRoot = await requireNestRoot(deps.rootPath);
    const view = await deps.view?.(nestRoot);
    // The peek would list hidden Projects in place; here they get their own group instead.
    const projects = await runAction(
      projectsAction,
      {},
      {
        folder: deps.rootPath,
        nestRoot,
        hidden: view && { ...view.hidden, showHidden: false },
      },
    );
    for (const line of formatProjectList(projects, deps.iconMode, deps.showHidden)) {
      deps.print(line);
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown projects error";
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, `Projects failed: ${message}`)),
    );
    return false;
  }
}

export async function projects(
  iconMode: CliIconMode = "auto",
  flags: HiddenFlags = {},
): Promise<void> {
  const success = await runProjectsCommand({
    rootPath: process.cwd(),
    print: resultsOutput(iconMode).print,
    printError: (line) => console.error(line),
    iconMode,
    showHidden: flags.showHidden ?? false,
    view: (nestRoot) => contentView(nestRoot, flags, process.env, warnOnStderr(iconMode)),
  });
  if (!success) process.exitCode = 1;
}

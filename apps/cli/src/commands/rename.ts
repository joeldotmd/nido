import { relative, resolve, sep } from "node:path";
import {
  findNidoNestRoot,
  PageRenameError,
  pageNamingFromSettings,
  renameAction,
  runAction,
  type PageNaming,
} from "@nido/core";
import { turnsIn } from "../nest-turn.js";
import { danger } from "../ui/style.js";
import { cliSettings } from "./content-view.js";
import { recoverCommand, type NestNameDeps } from "./recover-command.js";
import { undoLine } from "./undo.js";

export type RenameCommandDeps = NestNameDeps & {
  cwd: string;
  print(line: string): void;
  printError(line: string): void;
  /** Folder naming settings. Omit to use the defaults. */
  naming?: PageNaming;
};

/**
 * Print the new title and the undo command. Include both paths if the folder moved. Report Core's
 * reason if the rename fails, and the `nido recover` command if it stopped partway.
 */
export async function runRenameCommand(
  path: string,
  title: string,
  deps: RenameCommandDeps,
): Promise<boolean> {
  let nestRoot: string | null = null;
  try {
    nestRoot = await findNidoNestRoot(deps.cwd);
    if (!nestRoot) {
      deps.printError(
        danger(
          `Unable to rename \`${path}\`: the current folder is outside a registered Nido Nest.`,
        ),
      );
      return false;
    }
    const inNest = relative(nestRoot, resolve(deps.cwd, path)).split(sep).join("/") || ".";
    const result = await runAction(
      renameAction,
      { path: inNest, title },
      {
        folder: nestRoot,
        nestRoot,
        naming: deps.naming,
        authority: "local-cli",
        inTurn: turnsIn({
          nestRoot,
          doing: `rename \`${path}\``,
          printError: deps.printError,
        }),
      },
    );
    deps.print(
      result.moved
        ? `Renamed \`${inNest}\` to \`${result.path}\` and set the title to “${title.trim()}”`
        : `Changed the title of \`${result.path}\` to “${title.trim()}”`,
    );
    deps.print(undoLine(result.changeId));
    return true;
  } catch (error) {
    deps.printError(danger(error instanceof Error ? error.message : String(error)));
    if (error instanceof PageRenameError && error.transferId) {
      const command = await recoverCommand(error.transferId, nestRoot, deps);
      deps.printError(danger(`Recovery is required: run \`${command}\`.`));
    }
    return false;
  }
}

/** Run `nido rename` from the current folder and set exit code 1 on failure. */
export async function renameCommand(path: string, title: string): Promise<void> {
  const ok = await runRenameCommand(path, title, {
    cwd: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    naming: pageNamingFromSettings(await cliSettings(process.env)),
  });
  if (!ok) process.exitCode = 1;
}

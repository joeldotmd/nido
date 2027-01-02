import { resolve } from "node:path";
import * as prompt from "@clack/prompts";
import {
  deleteAction,
  deletePreviewAction,
  findNidoNestRoot,
  runAction,
  trashDeleteAction,
  TrashError,
  type DeletePreview,
} from "@nido/core";
import { deleteQuestionText } from "@nido/core/trash-text";
import { turnsIn } from "../nest-turn.js";
import { danger } from "../ui/style.js";
import { pathInNest } from "./content-view.js";

export type DeleteCommandDeps = {
  /** The folder the command runs from: the item's path starts here, and it picks the Nest. */
  cwd: string;
  print(line: string): void;
  printError(line: string): void;
  /** Whether stdin and stdout are terminals, so the command may ask. */
  interactive: boolean;
  /** Asks `line` with Yes and No, No selected; true only for Yes. */
  confirm(line: string): Promise<boolean>;
};

/** The yes/no question every permanent delete asks: Yes and No, with No selected. */
export async function askToConfirm(line: string): Promise<boolean> {
  const answer = await prompt.confirm({ message: line, initialValue: false });
  return !prompt.isCancel(answer) && answer === true;
}

/** The question before deleting `path`: the shared Delete question, then "Continue?". */
export function deleteQuestion(path: string, preview: DeletePreview): string {
  return `${deleteQuestionText(`\`${path}\``, preview)} Continue?`;
}

/**
 * Asks before a permanent delete. Without a terminal it asks nothing, prints why and what to run,
 * and answers false; so does No or Ctrl+C, which print nothing.
 */
export async function confirmInTerminal(
  question: string,
  refusal: string,
  deps: DeleteCommandDeps,
): Promise<"yes" | "no" | "no-terminal"> {
  if (!deps.interactive) {
    deps.printError(danger(refusal));
    return "no-terminal";
  }
  return (await deps.confirm(question)) ? "yes" : "no";
}

/**
 * `nido delete <path>` and `nido delete --trashed <path>`: asks in a terminal, then deletes the
 * item, or the item in the trash that was at `path` (the one trashed last), for good.
 */
export async function runDelete(
  path: string,
  options: { trashed: boolean },
  deps: DeleteCommandDeps,
): Promise<boolean> {
  try {
    const nestRoot = await findNidoNestRoot(deps.cwd);
    if (!nestRoot) {
      deps.printError(
        danger(`Unable to delete \`${path}\`: the current path is outside a registered Nido Nest.`),
      );
      return false;
    }
    const inNest = pathInNest(nestRoot, resolve(deps.cwd, path));
    const command = options.trashed ? `nido delete --trashed ${path}` : `nido delete ${path}`;
    const refusal = `Unable to delete \`${path}\`: confirmation requires a terminal. Run \`${command}\` in a terminal.`;

    const context = { folder: nestRoot, nestRoot, typedPath: path };
    const preview = await runAction(
      deletePreviewAction,
      options.trashed ? { trashedPath: inNest } : { path: inNest },
      context,
    );
    const answer = await confirmInTerminal(deleteQuestion(path, preview), refusal, deps);
    if (answer !== "yes") return answer === "no";
    const inTurn = turnsIn({
      nestRoot,
      doing: `delete \`${path}\``,
      printError: deps.printError,
    });
    const yes = { ...context, authority: "local-interactive", confirmed: true, inTurn } as const;
    const { entryId } = preview;
    if (entryId === undefined) await runAction(deleteAction, { path: inNest }, yes);
    else await runAction(trashDeleteAction, { entryId }, yes);
    deps.print(`Deleted \`${path}\``);
    return true;
  } catch (error) {
    deps.printError(danger(deleteFailure(error)));
    return false;
  }
}

/** The line for a failed delete: its own refusal for the Nest's top, else the error's message. */
function deleteFailure(error: unknown): string {
  if (error instanceof TrashError && error.code === "nest-top") {
    return "Unable to delete a Nest: `nido delete` only deletes items inside it.";
  }
  return error instanceof Error ? error.message : String(error);
}

/** Runs `nido delete` in this process's folder, setting the exit code when it fails. */
export async function deleteCommand(path: string, options: { trashed: boolean }): Promise<void> {
  const ok = await runDelete(path, options, {
    cwd: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    confirm: askToConfirm,
  });
  if (!ok) process.exitCode = 1;
}

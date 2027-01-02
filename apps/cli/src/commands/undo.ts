import { join } from "node:path";
import {
  EarlierUndoInterrupted,
  journalRelativePath,
  resolveHomePath,
  runAction,
  undoAction,
  UndoError,
  undoText,
  type undoChange,
  type UndoStep,
} from "@nido/core";
import { requireNestRoot } from "./content-catalog.js";
import { hasEnteredNest } from "./nest-target.js";
import { recoverCommand, type NestNameDeps } from "./recover-command.js";
import { turnsIn } from "../nest-turn.js";
import { command, danger, secondary } from "../ui/style.js";

export type UndoCommandDeps = {
  nestRootPath: string;
  /** Undo uses this Home's Nest list to locate the other Nest. */
  homePath?: string | null;
  print(line: string): void;
  printError(line: string): void;
  undo?: typeof undoChange;
  /** The folder the person is in, or null if unknown. Paths they can't use from there are absolute. */
  cwd?: string | null;
} & NestNameDeps;

/** What to run to finish an earlier undo, or which file to delete if it's damaged. */
async function interruptedLine(
  { undoId, nestRoot, isDamaged }: EarlierUndoInterrupted,
  deps: UndoCommandDeps,
): Promise<string> {
  if (!isDamaged) return undoText.undoInterrupted(await recoverCommand(undoId, nestRoot, deps));
  const path = journalRelativePath(undoId);
  return undoText.undoDamaged(deps.cwd === nestRoot ? path : join(nestRoot, ...path.split("/")));
}

/**
 * The line after a change that says its ID and how to undo it: "Run `nido undo <id>` to undo it."
 * After an undo, `what` is "redo it". `nest` names the Nest that holds the change, when it isn't
 * the one the command ran in.
 */
export function undoLine(id: string, what = "undo it", nest: string | null = null): string {
  const run = nest ? `nido undo ${id} --nest ${nest}` : `nido undo ${id}`;
  return `${secondary("Run")} \`${command(run)}\` ${secondary(`to ${what}.`)}`;
}

/** The line after an undo that stopped partway: "Run `nido recover <id>` to finish it." */
export function recoverLine(id: string): string {
  return `${secondary("Run")} \`${command(`nido recover ${id}`)}\` ${secondary("to finish it.")}`;
}

/** What one step of an undo did, in the words the command that does it uses. */
export function stepLine(step: UndoStep): string {
  if (step.action === "move") {
    const { from, to, fromNestName, toNestName } = step;
    if (!fromNestName || !toNestName) return `Moved \`${from}\` to \`${to}\``;
    const place = from === to ? `\`${toNestName}\`` : `\`${to}\` in \`${toNestName}\``;
    return `Moved \`${from}\` from \`${fromNestName}\` to ${place}`;
  }
  if (step.action === "trash") return `Moved \`${step.path}\` to trash`;
  if (step.action === "retitle") return `Restored the title of \`${step.path}\``;
  if (step.action === "move-blocks") {
    const kept = step.kept.map((path) => `\`${path}\``).join(", ");
    if (step.blocks === "unconfirmed") {
      const changed = `\`${step.path}\` changed before the undo finished`;
      return kept === ""
        ? `${changed}. Check it for the blocks`
        : `${changed}, so Nido didn't remove the blocks from ${kept}`;
    }
    const line =
      step.blocks === "restored"
        ? `Restored blocks to \`${step.path}\``
        : `Moved blocks out of \`${step.path}\``;
    if (kept === "") return line;
    return `${line}. ${step.kept.length === 1 ? "A copy remains" : "Copies remain"} in ${kept}`;
  }
  return `Restored \`${step.path}\``;
}

/** A missing Home needn't block an undo within one Nest. */
export function undoHomePath(): Promise<string | null> {
  return resolveHomePath({ env: process.env }).catch(() => null);
}

/**
 * `nido undo <id>` runs the shared `undo` action for that change in the current Nest.
 * It says what changed and how to redo it. If refused, it explains why and changes nothing.
 * Stopped after some steps, it says what it did and how to finish it: `nido recover <id>`.
 */
export async function runUndoCommand(id: string, deps: UndoCommandDeps): Promise<boolean> {
  try {
    const result = await runAction(
      undoAction,
      { changeId: id },
      {
        folder: deps.nestRootPath,
        nestRoot: deps.nestRootPath,
        homePath: deps.homePath ?? undefined,
        authority: "local-cli",
        undo: deps.undo,
        inTurn: turnsIn({
          nestRoot: deps.nestRootPath,
          doing: "undo",
          printError: deps.printError,
        }),
      },
    );
    result.steps.forEach((step) => deps.print(stepLine(step)));
    deps.print(undoLine(result.id, "redo it"));
    return true;
  } catch (error) {
    if (error instanceof UndoError && error.partial) {
      error.partial.steps.forEach((step) => deps.print(stepLine(step)));
      deps.printError(danger(error.message));
      deps.print(recoverLine(error.partial.id));
      return false;
    }
    if (error instanceof EarlierUndoInterrupted) {
      deps.printError(danger(await interruptedLine(error, deps)));
      return false;
    }
    const message = error instanceof Error ? error.message : String(error);
    deps.printError(
      danger(message.startsWith("Unable to") ? message : `Unable to undo: ${message}`),
    );
    return false;
  }
}

export async function undoCommand(id: string): Promise<boolean> {
  let nestRootPath: string;
  try {
    nestRootPath = await requireNestRoot();
  } catch (error) {
    console.error(danger(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
    return false;
  }
  const success = await runUndoCommand(id, {
    nestRootPath,
    homePath: await undoHomePath(),
    // `--nest` changed the current folder, not the one the person is in.
    cwd: hasEnteredNest() ? null : process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
  });
  if (!success) process.exitCode = 1;
  return success;
}

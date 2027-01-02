import {
  keptPathText,
  recoverAction,
  recoverListAction,
  runAction,
  undoRecoverAction,
  UndoError,
  type listUnfinishedTransfers,
  type listUnfinishedUndos,
  type recoverContentTransfer,
  type recoverUndo,
  type UnfinishedTransfer,
  type UnfinishedUndo,
  type UnreadableTransfer,
  type UnreadableUndo,
} from "@nido/core";
import { formatHistoryTimestamp, requireNestRoot } from "./content-catalog.js";
import { formatCliPath } from "./content-format.js";
import { field, printExecutionResult, type TransferResultDeps } from "./content-transfer.js";
import { recoverLine, stepLine, undoHomePath, undoLine } from "./undo.js";
import { turnsIn } from "../nest-turn.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { command, danger, heading, secondary, successStrong } from "../ui/style.js";

type RecoverCommandDeps = TransferResultDeps & {
  nestRootPath: string;
  /** Recovery uses this Home's Nest list to locate the other Nest. */
  homePath?: string | null;
  timeZone?: string;
  list?: typeof listUnfinishedTransfers;
  recover?: typeof recoverContentTransfer;
  listUndos?: typeof listUnfinishedUndos;
  recoverUndo?: typeof recoverUndo;
};

/** Print an error for a record that can't be read. */
function printUnreadable(
  kind: "transfer" | "undo",
  { id, path, message }: UnreadableTransfer | UnreadableUndo,
  deps: RecoverCommandDeps,
): void {
  // A schema error can run over many lines; the record's path says where to look.
  const reason = message.split("\n")[0];
  deps.printError(danger(`Unable to read ${kind} ${id} (\`${path}\`): ${reason}`));
}

/**
 * List undos after transfers. Show a recovery command only for undos that have stopped. Returns
 * false if a journal couldn't be read.
 */
function printUnfinishedUndos(
  { undos, unreadable }: { undos: UnfinishedUndo[]; unreadable: UnreadableUndo[] },
  deps: RecoverCommandDeps,
): boolean {
  for (const undo of unreadable) printUnreadable("undo", undo, deps);
  if (undos.length === 0) return unreadable.length === 0;
  deps.print("");
  deps.print(heading(`Unfinished undos: ${undos.length}`));
  for (const undo of undos) {
    deps.print("");
    deps.print(
      `${heading("Undo")}  ${secondary(`of ${undo.undoes}`)}${
        undo.running ? `  ${secondary("running")}` : ""
      }`,
    );
    deps.print(`  ${field("Undo ID", secondary(undo.id))}`);
    deps.print(`  ${field("Started", formatHistoryTimestamp(undo.startedAt, deps.timeZone))}`);
    deps.print(`  ${field("Done", `${undo.done} of ${undo.total} steps`)}`);
    if (!undo.running) deps.print(`  ${recoverLine(undo.id)}`);
  }
  return unreadable.length === 0;
}

const RECOVERY_LABELS: Record<UnfinishedTransfer["recovery"], Record<"copy" | "move", string>> = {
  "roll-back": { copy: "Removes what was copied", move: "Removes what was copied" },
  finish: { copy: "Finishes the copy", move: "Finishes the move" },
};

/** False when a record couldn't be read. */
function printUnfinished(
  { transfers, unreadable }: { transfers: UnfinishedTransfer[]; unreadable: UnreadableTransfer[] },
  deps: RecoverCommandDeps,
): boolean {
  const icons = getCliIcons(deps.iconMode);
  for (const transfer of unreadable) printUnreadable("transfer", transfer, deps);
  if (transfers.length === 0) {
    if (unreadable.length === 0) deps.print("No unfinished transfers in this Nest.");
    return unreadable.length === 0;
  }
  deps.print(heading(`Unfinished transfers: ${transfers.length}`));
  for (const transfer of transfers) {
    deps.print("");
    deps.print(
      `${heading(transfer.operation === "copy" ? "Copy" : "Move")}  ${formatCliPath(
        transfer.sourcePath,
      )} ${iconValue(icons.transfer, formatCliPath(transfer.targetPath))}${
        transfer.running ? `  ${secondary("running")}` : ""
      }`,
    );
    deps.print(`  ${field("Transfer ID", secondary(transfer.id))}`);
    deps.print(`  ${field("Started", formatHistoryTimestamp(transfer.startedAt, deps.timeZone))}`);
    // Recovery isn't offered while it runs: what it would do changes with the step it's on.
    if (!transfer.running) {
      deps.print(`  ${field("Recovery", RECOVERY_LABELS[transfer.recovery][transfer.operation])}`);
    }
  }
  deps.print("");
  deps.print(
    `${secondary("Run")} \`${command("nido recover <transfer ID>")}\` ${secondary("to recover one.")}`,
  );
  return unreadable.length === 0;
}

/**
 * `nido recover [id]`: with an ID, finishes that transfer, or rolls back a copy that stopped
 * partway, or finishes that undo; without one, lists the Nest's unfinished transfers and undos.
 */
export async function runRecoverCommand(
  id: string | undefined,
  deps: RecoverCommandDeps,
): Promise<boolean> {
  const { nestRootPath, list, listUndos, recover } = deps;
  const context = { folder: nestRootPath, nestRoot: nestRootPath };
  try {
    if (id === undefined) {
      const unfinished = await runAction(recoverListAction, {}, { ...context, list, listUndos });
      const canReadTransfers = printUnfinished(unfinished.transfers, deps);
      const canReadUndos = printUnfinishedUndos(unfinished.undos, deps);
      return canReadTransfers && canReadUndos;
    }
    if (await finishUndo(id, deps)) return true;
    const result = await runAction(
      recoverAction,
      { id },
      {
        ...context,
        recover,
        inTurn: recoverTurns(id, deps),
      },
    );
    if (result.status === "interrupted" && result.recovery === "rolled-back") {
      const icons = getCliIcons(deps.iconMode);
      const removed = result.keptPaths ? "" : ", so what it copied was removed";
      deps.print(
        `${successStrong(iconValue(icons.success, "Rolled back"))}: the transfer stopped while copying${removed}.`,
      );
      deps.print(`${secondary("Transfer ID:")} ${secondary(result.id)}`);
      result.keptPaths?.forEach((path) => deps.print(keptPathText(path)));
      return true;
    }
    return await printExecutionResult(result, deps);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.printError(
      danger(
        message.startsWith("Unable to")
          ? message
          : `Unable to recover${id ? ` "${id}"` : ""}: ${message}`,
      ),
    );
    if (error instanceof UndoError) {
      error.keptPaths.forEach((path) => deps.printError(keptPathText(path)));
    }
    return false;
  }
}

const recoverTurns = (id: string, { nestRootPath, printError }: RecoverCommandDeps) =>
  turnsIn({ nestRoot: nestRootPath, doing: `recover "${id}"`, printError });

/**
 * Finishes the undo with this ID, saying each step it ran, as `nido undo` does. False when no
 * unfinished undo has the ID; an undo that stops again throws its sentence.
 */
async function finishUndo(id: string, deps: RecoverCommandDeps): Promise<boolean> {
  try {
    const result = await runAction(
      undoRecoverAction,
      { id },
      {
        folder: deps.nestRootPath,
        nestRoot: deps.nestRootPath,
        homePath: deps.homePath ?? undefined,
        authority: "local-cli",
        recoverUndo: deps.recoverUndo,
        inTurn: recoverTurns(id, deps),
      },
    );
    if (!result) return false;
    result.steps.forEach((step) => deps.print(stepLine(step)));
    const unconfirmed = result.steps.some(
      (step) => step.action === "move-blocks" && step.blocks === "unconfirmed",
    );
    // Core refuses to redo it.
    if (!unconfirmed) deps.print(undoLine(result.id, "redo it"));
    return true;
  } catch (error) {
    if (error instanceof UndoError && error.partial) {
      error.partial.steps.forEach((step) => deps.print(stepLine(step)));
    }
    throw error;
  }
}

export async function transferRecover(
  id: string | undefined,
  iconMode: CliIconMode = "auto",
): Promise<boolean> {
  let nestRootPath: string;
  try {
    nestRootPath = await requireNestRoot();
  } catch (error) {
    console.error(danger(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
    return false;
  }
  const success = await runRecoverCommand(id, {
    nestRootPath,
    homePath: await undoHomePath(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
  });
  if (!success) process.exitCode = 1;
  return success;
}

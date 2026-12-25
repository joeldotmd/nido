import {
  listUnfinishedTransfers,
  recoverContentTransfer,
  type UnfinishedTransfer,
  type UnreadableTransfer,
} from "@nido/core";
import { formatHistoryTimestamp, requireNestRoot } from "./content-catalog.js";
import { formatCliPath } from "./content-format.js";
import { field, printExecutionResult, type TransferResultDeps } from "./content-transfer.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { command, danger, heading, secondary, successStrong } from "../ui/style.js";

type RecoverCommandDeps = TransferResultDeps & {
  nestRootPath: string;
  timeZone?: string;
  list?: typeof listUnfinishedTransfers;
  recover?: typeof recoverContentTransfer;
};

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
  for (const { id, path, message } of unreadable) {
    // A schema error can run over many lines; the record's path says where to look.
    const reason = message.split("\n")[0];
    deps.printError(danger(`Unable to read transfer ${id} (\`${path}\`): ${reason}`));
  }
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
 * partway; without one, lists the Nest's unfinished transfers.
 */
export async function runRecoverCommand(
  id: string | undefined,
  deps: RecoverCommandDeps,
): Promise<boolean> {
  try {
    if (id === undefined) {
      return printUnfinished(await (deps.list ?? listUnfinishedTransfers)(deps.nestRootPath), deps);
    }
    const result = await (deps.recover ?? recoverContentTransfer)(deps.nestRootPath, id);
    if (result.status === "interrupted" && result.recovery === "rolled-back") {
      const icons = getCliIcons(deps.iconMode);
      deps.print(
        `${successStrong(iconValue(icons.success, "Rolled back"))}: the transfer stopped while copying, so what it copied was removed.`,
      );
      deps.print(`${secondary("Transfer ID:")} ${secondary(result.id)}`);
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
    return false;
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
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
  });
  if (!success) process.exitCode = 1;
  return success;
}

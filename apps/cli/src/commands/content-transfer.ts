import * as prompt from "@clack/prompts";
import {
  executeContentTransfer,
  findRegisteredNestAt,
  planContentTransfer,
  resolveHomePath,
  restoreNameTakenText,
  transferIfNameTaken,
  TrashError,
  type ContentTransferExecutionResult,
  type ContentTransferIfTaken,
  type ContentTransferOperation,
  type ContentTransferPlan,
  type DuplicateNames,
  type TrashEntry,
  type TransferLinkResult,
} from "@nido/core";
import {
  MOVE_REVIEW_LABELS,
  moveLinkResultReview,
  moveReview,
  unfixedGroups,
  type MoveReviewUnfixed,
} from "@nido/core/move-review";
import { basename, dirname, resolve } from "node:path";
import { formatCliPath, formatDiscoveryEntryInline, type CliPlatform } from "./content-format.js";
import { cliSettings } from "./content-view.js";
import { askRestoreIfTaken } from "./trash.js";
import { undoLine } from "./undo.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import {
  accent,
  danger,
  dangerStrong,
  path,
  secondary,
  successStrong,
  warning,
  warningStrong,
} from "../ui/style.js";

export type TransferCliOptions = {
  /** A copy runs without asking. A move never asks, so it has no `--yes`. */
  yes?: boolean;
  dryRun?: boolean;
  /** A move leaves every link as written. */
  leaveLinks?: boolean;
  /** A move leaves the links in these files and folders as written. Written like the source. */
  leaveLinksIn?: string[];
  /**
   * When the target's name is taken. Without it, the Duplicate names setting decides, and under
   * "Ask every time" the command asks in a terminal.
   */
  ifTaken?: ContentTransferIfTaken;
};

/** The output and Nest lookup a transfer's result needs. */
export type TransferResultDeps = {
  print(line: string): void;
  printError(line: string): void;
  iconMode?: CliIconMode;
  /** The folders the result's source and target paths are relative to, as in `cliPathFrom`. */
  roots?: { source: string; target: string };
  /** The slug of the Nest at `rootPath`, or null. Defaults to the saved Home's. */
  nestName?(rootPath: string): Promise<string | null>;
};

type TransferCommandDeps = TransferResultDeps & {
  rootPath: string;
  sourceCwd?: string;
  platform?: CliPlatform;
  confirm?(message: string): Promise<boolean | null>;
  /** Whether stdin and stdout are terminals, so the command may ask when the name is taken. */
  interactive?: boolean;
  /** The Duplicate names setting, for a taken name with no `--keep-both` or `--replace`. */
  duplicateNames?: DuplicateNames;
  /** Asks what to do when the target's name is taken, under `line`; null for Cancel. */
  askIfTaken?(line: string): Promise<ContentTransferIfTaken | null>;
  plan?: typeof planContentTransfer;
  execute?: typeof executeContentTransfer;
};

export function field(label: string, value: string): string {
  return `${secondary(`${label}:`.padEnd(14))}${value}`;
}

function printPlan(plan: ContentTransferPlan, deps: TransferCommandDeps): void {
  const icons = getCliIcons(deps.iconMode);
  deps.print(field("Operation", plan.operation === "copy" ? "Copy" : "Move"));
  if (plan.source) {
    deps.print(
      field(
        "Source",
        formatDiscoveryEntryInline(plan.source, deps.platform ?? process.platform, deps.iconMode),
      ),
    );
  } else {
    deps.print(field("Source", formatCliPath(plan.sourcePath, plan.sourceRootPath)));
  }
  deps.print(
    field("Target", iconValue(icons.transfer, formatCliPath(plan.targetPath, plan.targetRootPath))),
  );

  if (plan.snapshot) {
    deps.print(field("Entries", String(plan.snapshot.entries.length)));
    deps.print(field("Bytes", String(plan.snapshot.totalBytes)));
  }

  if (plan.status === "ready") {
    deps.print(field("Status", successStrong(iconValue(icons.success, "Ready"))));
    deps.print(
      field(
        "Collision",
        secondary(
          plan.replacesTarget
            ? "Move the existing item to trash first"
            : "Destination must not already exist",
        ),
      ),
    );
  } else {
    deps.print(field("Status", dangerStrong(iconValue(icons.warning, "Blocked"))));
    printConflicts(plan, deps);
  }
}

function printConflicts(plan: ContentTransferPlan, deps: Pick<TransferResultDeps, "printError">) {
  for (const conflict of plan.conflicts) {
    deps.printError(
      danger(`Conflict: ${conflict.code}: ${conflict.message} [${formatCliPath(conflict.path)}]`),
    );
  }
}

/** A move's link edits for `--dry-run`: every edit, by file, then what the edits won't fix. */
function printLinks(plan: ContentTransferPlan, deps: TransferCommandDeps) {
  const review = moveReview(plan);
  const arrow = getCliIcons(deps.iconMode).transfer || "->";
  deps.print(field(MOVE_REVIEW_LABELS.links, review.links));

  if (review.files.length > 0) {
    deps.print("");
    for (const [index, file] of review.files.entries()) {
      const heading = file.moves
        ? `${path(file.path)}  ${secondary(`(${file.moves})`)}`
        : path(file.path);
      if (index > 0) deps.print("");
      deps.print(heading);
      const width = Math.max(arrow.length, ...file.edits.map((edit) => String(edit.line).length));
      for (const edit of file.edits) {
        deps.print(`  ${secondary(String(edit.line).padStart(width))}  ${edit.before}`);
        deps.print(`  ${" ".repeat(width - arrow.length)}${accent(arrow)}  ${edit.after}`);
      }
    }
  }
  printUnfixed(review.unfixed, deps);
}

/** Align columns within each group using the width of each cell in the terminal. */
function printUnfixed(unfixed: MoveReviewUnfixed[], deps: Pick<TransferResultDeps, "print">): void {
  for (const { heading, entries } of unfixedGroups(unfixed)) {
    const rows = entries.map(({ path, line, link, reason }) => ({
      cells: [line === null ? path : `${path}:${line}`, ...(link === null ? [] : [link])],
      reason,
    }));
    const widthOf = (column: number) =>
      Math.max(...rows.map((row) => Bun.stringWidth(row.cells[column] ?? "")));
    const widths = [widthOf(0), widthOf(1)];
    deps.print("");
    deps.print(warning(heading));
    for (const { cells, reason } of rows) {
      const padded = cells.map(
        (cell, column) => cell + " ".repeat(widths[column]! - Bun.stringWidth(cell)),
      );
      deps.print(`  ${padded.join("  ")}  ${secondary(reason)}`);
    }
  }
}

/** What a finished move did to links: how many it updated, and the files it had to leave. */
function printLinkResult(
  links: TransferLinkResult,
  operation: ContentTransferOperation,
  deps: TransferResultDeps,
): void {
  const review = moveLinkResultReview(links, operation);
  if (!review) return;
  deps.print(field(MOVE_REVIEW_LABELS.links, review.links));
  printUnfixed(review.unfixed, deps);
}

async function savedHomeNestName(rootPath: string): Promise<string | null> {
  const homePath = await resolveHomePath({ env: process.env }).catch(() => null);
  if (!homePath) return null;
  return (await findRegisteredNestAt(homePath, rootPath).catch(() => null))?.slug ?? null;
}

/**
 * `nido recover <id>`, with `--nest` naming the Nest that holds the transfer: a move into another
 * Nest keeps it there, not where the command ran.
 */
async function recoverCommand(
  id: string,
  transactionPath: string | null,
  deps: TransferResultDeps,
): Promise<string> {
  // The record is `<Nest>/.nido/transactions/transfers/<id>.json`.
  const nestRoot = transactionPath ? resolve(transactionPath, "..", "..", "..", "..") : null;
  const nest = nestRoot ? await (deps.nestName ?? savedHomeNestName)(nestRoot) : null;
  return nest ? `nido recover ${id} --nest ${nest}` : `nido recover ${id}`;
}

/**
 * How to undo a transfer that's done, if it can be. The record of one from another Nest is in the
 * Nest it went into, so the line names that Nest with `--nest`. A move between Nests is undone only
 * when the saved Home lists both, so otherwise nothing is printed.
 */
async function printUndo(
  result: Extract<ContentTransferExecutionResult, { status: "complete" }>,
  deps: TransferResultDeps,
): Promise<void> {
  if (!result.undo) return;
  const { nestRootPath, fromOtherNest, movedFromNest } = result.undo;
  const nestName = deps.nestName ?? savedHomeNestName;
  const nest = fromOtherNest ? await nestName(nestRootPath) : null;
  if (movedFromNest && (!nest || !(await nestName(movedFromNest)))) return;
  deps.print(undoLine(result.id, "undo it", nest));
}

/** The line for the item a Replace moved to trash, as `nido trash add` says it. */
function printReplaced(replaced: TrashEntry | undefined, deps: Pick<TransferResultDeps, "print">) {
  if (replaced) deps.print(`Moved \`${replaced.path}\` to trash`);
}

/** The target as typed, with the name Keep both gave it. */
function typedTarget(typed: string, plan: ContentTransferPlan): string {
  const name = basename(plan.targetPath);
  if (basename(typed) === name) return typed;
  const folder = typed.replace(/[^/\\]*[/\\]*$/u, "");
  return `${folder}${name}`;
}

export async function printExecutionResult(
  result: ContentTransferExecutionResult,
  deps: TransferResultDeps,
): Promise<boolean> {
  const icons = getCliIcons(deps.iconMode);
  // Done or not, the item a Replace moved to trash is still there.
  printReplaced(result.replaced, deps);
  if (result.status === "complete") {
    const verb = result.operation === "copy" ? "Copied" : "Moved";
    deps.print(
      `${successStrong(iconValue(icons.success, verb))}: ${formatCliPath(result.sourcePath, deps.roots?.source)} ${iconValue(
        icons.transfer,
        formatCliPath(result.targetPath, deps.roots?.target),
      )}`,
    );
    deps.print(`${secondary("Transfer ID:")} ${secondary(result.id)}`);
    if (result.links) printLinkResult(result.links, result.operation, deps);
    await printUndo(result, deps);
    return true;
  }

  if (result.status === "blocked") {
    deps.printError(dangerStrong(iconValue(icons.warning, "Transfer blocked")));
    for (const conflict of result.conflicts) {
      deps.printError(danger(`  ${conflict.code}: ${conflict.message}`));
    }
    return false;
  }

  deps.printError(warningStrong(iconValue(icons.warning, "Transfer interrupted")));
  deps.printError(`  ${result.message}`);
  deps.printError(`  Transfer ID: ${result.id}`);
  if (result.recovery === "rolled-back") {
    deps.printError(`  ${secondary("Created target state was rolled back safely.")}`);
  } else {
    const command = await recoverCommand(result.id, result.transactionPath, deps);
    deps.printError(`  ${danger(`Recovery is required: run \`${command}\`.`)}`);
    if (result.transactionPath) {
      deps.printError(`  ${secondary(`Transaction: ${path(result.transactionPath)}`)}`);
    }
  }
  return false;
}

export async function runContentTransferCommand(
  operation: ContentTransferOperation,
  sourcePath: string,
  targetPath: string,
  deps: TransferCommandDeps,
  options: TransferCliOptions = {},
): Promise<boolean> {
  try {
    const sourceAbsolute = resolve(deps.sourceCwd ?? process.cwd(), sourcePath);
    const sourceName = basename(sourceAbsolute);
    if (!sourceName) throw new Error("Transfer source must name a file or directory");

    const plan = deps.plan ?? planContentTransfer;
    const planWith = (ifTaken: ContentTransferIfTaken | undefined) =>
      plan(operation, dirname(sourceAbsolute), sourceName, deps.rootPath, targetPath, {
        leaveLinks: options.leaveLinks === true,
        leaveLinksIn: (options.leaveLinksIn ?? []).map((left) =>
          resolve(deps.sourceCwd ?? process.cwd(), left),
        ),
        ifTaken,
      });
    const ifTaken = transferIfNameTaken(
      operation,
      sourceAbsolute,
      resolve(deps.rootPath, targetPath),
      options.ifTaken,
      deps.duplicateNames ?? "ask",
    );
    let transferPlan = await planWith(ifTaken);
    // The name is taken and nothing chose: ask in a terminal, or say what to add. A dry run only
    // shows the plan, with its conflict.
    const taken = transferPlan.conflicts.find((conflict) => conflict.code === "target-exists");
    if (taken && !ifTaken && !options.dryRun) {
      const line = restoreNameTakenText(taken.path);
      if (!deps.interactive) {
        deps.printError(danger(`Unable to ${operation} \`${sourcePath}\`: ${line}`));
        deps.printError(danger("Add `--keep-both` or `--replace`."));
        return false;
      }
      const choice = await (deps.askIfTaken ?? askRestoreIfTaken)(line);
      if (!choice) return true;
      transferPlan = await planWith(choice);
    }
    // A move runs right away, with no preview and no question: only `--dry-run` shows the plan.
    // A conflict still stops it before anything moves.
    const immediate = operation === "move" && !options.dryRun;
    if (immediate) {
      if (transferPlan.status !== "ready") {
        printConflicts(transferPlan, deps);
        return false;
      }
      const result = await (deps.execute ?? executeContentTransfer)(transferPlan, {
        confirmed: true,
        planId: transferPlan.id,
        authority: "local-cli",
      });
      if (result.status !== "complete") return await printExecutionResult(result, deps);
      printReplaced(result.replaced, deps);
      deps.print(`Moved \`${sourcePath}\` to \`${typedTarget(targetPath, transferPlan)}\``);
      await printUndo(result, deps);
      return true;
    }

    printPlan(transferPlan, deps);
    if (transferPlan.status !== "ready") return false;
    if (transferPlan.links) printLinks(transferPlan, deps);

    if (options.dryRun) {
      deps.print("");
      deps.print(secondary("Dry run: no filesystem changes were made."));
      return true;
    }

    let authority: "local-interactive" | "local-scripted" = "local-scripted";
    if (!options.yes) {
      const confirm =
        deps.confirm ??
        (async (message: string) => {
          const answer = await prompt.confirm({ message, initialValue: false });
          return prompt.isCancel(answer) ? null : Boolean(answer);
        });
      const approved = await confirm(
        `${operation === "copy" ? "Copy" : "Move"} ${path(sourcePath)} to ${path(typedTarget(targetPath, transferPlan))}?`,
      );
      if (!approved) {
        deps.print("");
        deps.print(secondary("Transfer canceled. No filesystem changes were made."));
        return false;
      }
      authority = "local-interactive";
    }

    const execute = deps.execute ?? executeContentTransfer;
    const result = await execute(transferPlan, {
      confirmed: true,
      planId: transferPlan.id,
      authority,
    });
    deps.print("");
    return await printExecutionResult(result, {
      ...deps,
      roots: { source: transferPlan.sourceRootPath, target: transferPlan.targetRootPath },
    });
  } catch (error) {
    // Replace's move to trash failed: its sentence says why, and nothing moved.
    if (error instanceof TrashError) {
      deps.printError(danger(error.message));
      return false;
    }
    deps.printError(
      danger(`Transfer failed: ${error instanceof Error ? error.message : String(error)}`),
    );
    return false;
  }
}

async function runDefaultTransfer(
  operation: ContentTransferOperation,
  sourcePath: string,
  targetPath: string,
  iconMode: CliIconMode,
  options: TransferCliOptions,
): Promise<boolean> {
  const success = await runContentTransferCommand(
    operation,
    sourcePath,
    targetPath,
    {
      rootPath: process.cwd(),
      sourceCwd: process.cwd(),
      print: (line) => console.log(line),
      printError: (line) => console.error(line),
      platform: process.platform,
      iconMode,
      interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
      duplicateNames: (await cliSettings(process.env))["files.duplicateNames"],
    },
    options,
  );
  if (!success) process.exitCode = 1;
  return success;
}

export async function contentCopy(
  sourcePath: string,
  targetPath: string,
  iconMode: CliIconMode = "auto",
  options: TransferCliOptions = {},
): Promise<boolean> {
  return runDefaultTransfer("copy", sourcePath, targetPath, iconMode, options);
}

export async function contentMove(
  sourcePath: string,
  targetPath: string,
  iconMode: CliIconMode = "auto",
  options: TransferCliOptions = {},
): Promise<boolean> {
  return runDefaultTransfer("move", sourcePath, targetPath, iconMode, options);
}

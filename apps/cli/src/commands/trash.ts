import { resolve } from "node:path";
import * as prompt from "@clack/prompts";
import {
  describeEmptyTrash,
  emptyTrashText,
  findNidoNestRoot,
  restoreNameTakenText,
  runAction,
  trashAddAction,
  trashEmptyAction,
  TrashError,
  trashEmptyText,
  trashListAction,
  trashRestoreAction,
  trashTimeLeft,
  type TrashListItem,
  type TrashShow,
} from "@nido/core";
import { NestBusyError, turnsIn } from "../nest-turn.js";
import { TRASH_SHOW_TYPES } from "../type-option.js";
import { choiceAnswer } from "../prompts/prompt-answers.js";
import { askToConfirm, confirmInTerminal, type DeleteCommandDeps } from "./delete.js";
import {
  getCliIcons,
  iconColumn,
  iconColumnWidth,
  type CliIconMode,
  type CliIcons,
} from "../ui/icons.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger, secondary } from "../ui/style.js";
import {
  characterWidth,
  directoryTypeLabel,
  formatTypeAnnotation,
  padName,
  type CliPlatform,
} from "./content-format.js";
import { cliSettings, pathInNest } from "./content-view.js";
import { undoLine } from "./undo.js";

export type TrashCommandDeps = {
  /** The folder the command runs from: the item's path starts here, and it picks the Nest. */
  cwd: string;
  print(line: string): void;
  printError(line: string): void;
  iconMode?: CliIconMode;
  platform?: CliPlatform;
  /** Today, for "Today" in the list. */
  now?: Date;
  /** The time zone dates are written in. Defaults to this computer's. */
  timeZone?: string;
  /** Where the Home and its settings are found. Defaults to this process's. */
  env?: Readonly<Record<string, string | undefined>>;
};

function printFailure(error: unknown, deps: TrashCommandDeps): false {
  deps.printError(danger(error instanceof Error ? error.message : String(error)));
  return false;
}

/** The Nest the command runs in, or null, with the refusal printed, when it's outside every Nest. */
async function nestRootOr(refusal: string, deps: TrashCommandDeps): Promise<string | null> {
  const root = await findNidoNestRoot(deps.cwd);
  if (!root) deps.printError(danger(refusal));
  return root;
}

/** `nido trash add <path>`: moves the item to the Nest's trash, asking nothing. */
export async function runTrashAdd(path: string, deps: TrashCommandDeps): Promise<boolean> {
  try {
    const nestRoot = await nestRootOr(
      `Unable to move \`${path}\` to trash: the current path isn't inside a registered Nido Nest.`,
      deps,
    );
    if (!nestRoot) return false;
    const entry = await runAction(
      trashAddAction,
      { path: pathInNest(nestRoot, resolve(deps.cwd, path)) },
      {
        folder: nestRoot,
        nestRoot,
        authority: "local-cli",
        typedPath: path,
        inTurn: turnsIn({
          nestRoot,
          doing: `move \`${path}\` to trash`,
          printError: deps.printError,
        }),
      },
    );
    deps.print(`Moved \`${path}\` to trash`);
    deps.print(undoLine(entry.id));
    return true;
  } catch (error) {
    return printFailure(error, deps);
  }
}

const byteUnits = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/** "512 bytes", "4.2 kB": decimal units, as file managers show them. "—" when unknown. */
export function formatTrashSize(size: number | null): string {
  if (size === null) return "—";
  let exponent = size > 0 ? Math.min(Math.floor(Math.log10(size) / 3), byteUnits.length - 1) : 0;
  // 999,999 bytes rounds to 1,000 kB, which reads better as 1 MB.
  if (exponent > 0 && exponent < byteUnits.length - 1 && size / 1000 ** exponent >= 999.95) {
    exponent += 1;
  }
  return new Intl.NumberFormat("en-US", {
    style: "unit",
    unit: byteUnits[exponent],
    unitDisplay: exponent === 0 ? "long" : "short",
    maximumFractionDigits: exponent === 0 ? 0 : 1,
  }).format(size / 1000 ** exponent);
}

/** "Today, 9:14 AM", "Yesterday, 6:02 PM", or "Dec 6, 2026", in local time. "—" when unknown. */
export function formatTrashedAt(value: string | null, now: Date, timeZone?: string): string {
  if (value === null) return "—";
  const date = new Date(value);
  const day = (when: Date) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(when);
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
  if (day(date) === day(now)) return `Today, ${time}`;
  if (day(date) === day(yesterday)) return `Yesterday, ${time}`;
  return day(date);
}

function typeLabel(row: TrashListItem, platform: CliPlatform): string {
  if (row.kind === "page") return row.role === "project" ? "Project" : "Page";
  if (row.kind === "container") return directoryTypeLabel(platform);
  if (row.kind === "file") return "File";
  if (row.kind === "reference") return "Reference";
  if (row.kind === "symlink") return "Symlink";
  if (row.kind === "invalid-reference") return "Invalid reference";
  return "Unsupported";
}

function rowIcon(row: TrashListItem, icons: CliIcons): string {
  if (row.kind === "page") return row.role === "project" ? icons.project : icons.page;
  if (row.kind === "container") return icons.directory;
  if (row.kind === "file") return icons.file;
  if (row.kind === "reference") return icons.reference;
  if (row.kind === "symlink") return icons.symlink;
  if (row.kind === "invalid-reference") return icons.invalidReference;
  return icons.unsupported;
}

/** The folder an item was in, Nest-relative; ". (Current path)" for the Nest's top. */
function location(path: string): string {
  const at = path.lastIndexOf("/");
  return at === -1 ? ". (Current path)" : path.slice(0, at);
}

/**
 * The trash as rows: the item's icon, name and type as `nido list` writes them, then where it
 * was, when it was trashed, and its size. A damaged entry's location is "Unknown", in secondary
 * text.
 */
export function formatTrashList(
  rows: TrashListItem[],
  options: {
    iconMode?: CliIconMode;
    platform?: CliPlatform;
    now: Date;
    timeZone?: string;
    /** Whether rows have a "Time left" cell: false when items stay until deleted ("Never"). */
    timeLeft: boolean;
  },
): string[] {
  const icons = getCliIcons(options.iconMode);
  const platform = options.platform ?? process.platform;
  const cells = rows.map((row) => ({
    icon: rowIcon(row, icons),
    name: row.name,
    type: `(${typeLabel(row, platform)})`,
    location: row.path === null ? "Unknown" : location(row.path),
    damaged: row.path === null,
    date: formatTrashedAt(row.trashedAt, options.now, options.timeZone),
    left: trashTimeLeft(row.expiresAt, options.now)?.text ?? "—",
    size: formatTrashSize(row.size),
  }));
  const width = (pick: (cell: (typeof cells)[number]) => string) =>
    cells.reduce((most, cell) => Math.max(most, characterWidth(pick(cell))), 0);
  const iconWidth = iconColumnWidth(cells.map((cell) => cell.icon));
  const nameWidth = width((cell) => cell.name);
  const typeWidth = width((cell) => cell.type);
  const locationWidth = width((cell) => cell.location);
  const dateWidth = width((cell) => cell.date);
  const leftWidth = width((cell) => cell.left);
  return cells.map((cell) => {
    const type =
      formatTypeAnnotation(cell.type.slice(1, -1)) +
      " ".repeat(typeWidth - characterWidth(cell.type));
    const place = padName(cell.location, locationWidth);
    return [
      `${iconColumn(cell.icon, iconWidth)}${padName(cell.name, nameWidth)}`,
      type,
      cell.damaged ? secondary(place) : place,
      padName(cell.date, dateWidth),
      ...(options.timeLeft ? [padName(cell.left, leftWidth)] : []),
      cell.size,
    ].join("  ");
  });
}

/**
 * `nido trash list`: what's in the Nest's trash, newest first; with `show`, only what that list's
 * Trash shows (`-t page`, `-t project`).
 */
export async function runTrashList(
  deps: TrashCommandDeps,
  show: TrashShow = "all",
): Promise<boolean> {
  try {
    const nestRoot = await nestRootOr(
      "Unable to list trash: the current path is outside a registered Nido Nest.",
      deps,
    );
    if (!nestRoot) return false;
    const retention = (await cliSettings(deps.env ?? process.env))["trash.retention"];
    const { entries: rows } = await runAction(
      trashListAction,
      { show },
      { folder: nestRoot, nestRoot, trashRetention: retention },
    );
    if (rows.length === 0) {
      deps.print(trashEmptyText(show).title);
      return true;
    }
    const lines = formatTrashList(rows, {
      iconMode: deps.iconMode,
      platform: deps.platform,
      now: deps.now ?? new Date(),
      timeZone: deps.timeZone,
      timeLeft: retention !== "never",
    });
    for (const line of lines) deps.print(line);
    return true;
  } catch (error) {
    return printFailure(error, deps);
  }
}

/** What to do when a restored item's name is taken. */
export type TrashRestoreChoice = "keep-both" | "replace";

export type TrashRestoreDeps = TrashCommandDeps & {
  /** Whether stdin and stdout are terminals, so the command may ask. */
  interactive: boolean;
  /** Asks what to do when the name is taken, under `line`; null for Cancel. */
  askIfTaken(line: string): Promise<TrashRestoreChoice | null>;
};

const RESTORE_CHOICES = [
  { value: "keep-both", label: "Keep both" },
  { value: "replace", label: "Replace" },
  { value: "cancel", label: "Cancel" },
] as const;

/** The question when the name is taken: Keep both, Replace or Cancel, with Cancel selected. */
export async function askRestoreIfTaken(line: string): Promise<TrashRestoreChoice | null> {
  const answer = choiceAnswer(
    await prompt.select({ message: line, options: [...RESTORE_CHOICES], initialValue: "cancel" }),
    RESTORE_CHOICES,
  );
  return answer === "cancel" ? null : answer;
}

/**
 * `nido trash restore <path>`: puts back the item that was at `path`. When its name is taken and
 * no choice was given, the Duplicate names setting decides: under Keep both it comes back as
 * "name (restored)", under Replace the item in its place goes to the trash; otherwise it asks in a terminal, and without one it stops and says what to add.
 */
export async function runTrashRestore(
  path: string,
  ifTaken: TrashRestoreChoice | undefined,
  deps: TrashRestoreDeps,
): Promise<boolean> {
  try {
    const nestRoot = await nestRootOr(
      `Unable to restore \`${path}\`: the current path is outside a registered Nido Nest.`,
      deps,
    );
    if (!nestRoot) return false;
    const duplicateNames = (await cliSettings(deps.env ?? process.env))["files.duplicateNames"];
    const restore = (choice: TrashRestoreChoice | undefined) =>
      runAction(
        trashRestoreAction,
        { path: pathInNest(nestRoot, resolve(deps.cwd, path)), ifTaken: choice },
        {
          folder: nestRoot,
          nestRoot,
          authority: "local-cli",
          typedPath: path,
          duplicateNames,
          inTurn: turnsIn({
            nestRoot,
            doing: `restore \`${path}\``,
            printError: deps.printError,
          }),
        },
      );
    let result;
    try {
      result = await restore(ifTaken);
    } catch (error) {
      if (!(error instanceof TrashError) || error.code !== "name-taken" || !error.place) {
        throw error;
      }
      if (!deps.interactive) {
        deps.printError(danger(error.message));
        deps.printError(danger("Add `--keep-both` or `--replace`."));
        return false;
      }
      const choice = await deps.askIfTaken(restoreNameTakenText(error.place));
      if (!choice) return true;
      result = await restore(choice);
    }
    if (result.replaced) deps.print(`Moved \`${result.replaced.path}\` to trash`);
    deps.print(result.beside ? `Restored as \`${result.path}\`` : `Restored \`${result.path}\``);
    if (result.changeId) deps.print(undoLine(result.changeId));
    return true;
  } catch (error) {
    return printFailure(error, deps);
  }
}

export type TrashEmptyDeps = TrashCommandDeps &
  Omit<DeleteCommandDeps, "cwd" | "print" | "printError">;

/**
 * `nido trash empty`: asks in a terminal, then deletes for good what the question counted, so an
 * item trashed while it waits stays; with `show`, only what that list's Trash shows (`-t page`,
 * `-t project`). An empty trash asks nothing. Stopped part of the way, it says how many went before
 * it stopped.
 */
export async function runTrashEmpty(
  deps: TrashEmptyDeps,
  show: TrashShow = "all",
): Promise<boolean> {
  try {
    const nestRoot = await nestRootOr(
      "Unable to empty trash: the current path is outside a registered Nido Nest.",
      deps,
    );
    if (!nestRoot) return false;
    const { items, entryIds } = await describeEmptyTrash(nestRoot, { show });
    if (items === 0) {
      deps.print(trashEmptyText(show).title);
      return true;
    }
    const command =
      show === "all" ? "nido trash empty" : `nido trash empty -t ${TRASH_SHOW_TYPES[show]}`;
    const answer = await confirmInTerminal(
      `${emptyTrashText(items, show)} Continue?`,
      `Unable to empty trash: confirmation requires a terminal. Run \`${command}\` in a terminal.`,
      deps,
    );
    if (answer !== "yes") return answer === "no";
    const takeTurn = turnsIn({
      nestRoot,
      doing: "empty trash",
      printError: deps.printError,
    });
    // Save the reason before Core turns the timeout into a generic deletion error.
    let busy: NestBusyError | undefined;
    const inTurn: typeof takeTurn = (turn, task) =>
      takeTurn(turn, task).catch((error: unknown) => {
        if (error instanceof NestBusyError) busy = error;
        throw error;
      });
    const { deleted, stopped } = await runAction(
      trashEmptyAction,
      { entryIds, show },
      { folder: nestRoot, nestRoot, authority: "local-interactive", confirmed: true, inTurn },
    );
    if (stopped && busy) {
      if (deleted === 0) return printFailure(busy, deps);
      const before = `Deleted \`${deleted}\` ${deleted === 1 ? "item" : "items"} before stopping.`;
      const line = `Unable to finish emptying trash: ${busy.reason}. ${before} Try again in a moment.`;
      return printFailure(new Error(line), deps);
    }
    if (stopped) return printFailure(stopped, deps);
    if (deleted === 0) deps.print(trashEmptyText(show).title);
    else deps.print(`Deleted ${deleted} ${deleted === 1 ? "item" : "items"} from the trash`);
    return true;
  } catch (error) {
    return printFailure(error, deps);
  }
}

/** The trash actions `nido trash` takes. */
export const TRASH_ACTIONS = ["add", "list", "restore", "empty"] as const;
export type TrashAction = (typeof TRASH_ACTIONS)[number];

export function isTrashAction(value: unknown): value is TrashAction {
  return TRASH_ACTIONS.some((action) => action === value);
}

/** Runs `nido trash add` in this process's folder, setting the exit code when it fails. */
export async function trashAdd(path: string, iconMode: CliIconMode = "auto"): Promise<void> {
  const ok = await runTrashAdd(path, {
    cwd: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
  });
  if (!ok) process.exitCode = 1;
}

/** Runs `nido trash list` in this process's folder, setting the exit code when it fails. */
export async function trashList(
  iconMode: CliIconMode = "auto",
  show: TrashShow = "all",
): Promise<void> {
  const ok = await runTrashList(
    {
      cwd: process.cwd(),
      print: resultsOutput(iconMode).print,
      printError: (line) => console.error(line),
      iconMode,
    },
    show,
  );
  if (!ok) process.exitCode = 1;
}

/** Runs `nido trash restore` in this process's folder, setting the exit code when it fails. */
export async function trashRestore(
  path: string,
  ifTaken: TrashRestoreChoice | undefined,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  const ok = await runTrashRestore(path, ifTaken, {
    cwd: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    askIfTaken: askRestoreIfTaken,
  });
  if (!ok) process.exitCode = 1;
}

/** Runs `nido trash empty` in this process's folder, setting the exit code when it fails. */
export async function trashEmpty(show: TrashShow = "all"): Promise<void> {
  const ok = await runTrashEmpty(
    {
      cwd: process.cwd(),
      print: (line) => console.log(line),
      printError: (line) => console.error(line),
      interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
      confirm: askToConfirm,
    },
    show,
  );
  if (!ok) process.exitCode = 1;
}

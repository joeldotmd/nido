import {
  findNidoNestRoot,
  findRegisteredNestAt,
  isDaemonUpToDate,
  requireHomePath,
  resolveHomePath,
  buildIdMap,
  ensureItemId,
  readContentHistory,
  readResolvedContentHistory,
  refreshNestCatalog,
  refreshRegisteredNestCatalogs,
  type CatalogEvent,
  type CatalogRefreshResult,
} from "@nido/core";
import {
  getDaemonStatus,
  installDaemonForHome,
  restartDaemonForHome,
  runMonitorInTerminal,
  stopDaemon,
  uninstallDaemonForHome,
} from "@nido/daemon";
import { posix, relative, resolve, sep } from "node:path";
import { getCliIcons, type CliIconMode } from "../ui/icons.js";
import { daemonErrorLine, daemonStatusLines, type DaemonCliAction } from "./daemon-status.js";
import { requireNamedNest } from "./nest-target.js";
import { NestBusyError, turnsIn } from "../nest-turn.js";
import { displayPagedOutput } from "../ui/pager.js";
import { resultsOutput } from "../ui/results-output.js";
import {
  accent,
  border,
  danger,
  dangerStrong,
  heading,
  path as pathStyle,
  secondary,
  successStrong,
} from "../ui/style.js";

export async function requireNestRoot(path = process.cwd()): Promise<string> {
  const root = await findNidoNestRoot(path);
  if (!root) throw new Error("Current path is not inside a registered Nido Nest");
  return root;
}

/**
 * Refreshes the catalog of the Nest at `cwd` before a read, unless the monitor keeps it up to
 * date. `cwd` and `env` are this process's by default; tests pass their own.
 */
export async function refreshCatalogForReadFallback(
  options: { cwd?: string; env?: Readonly<Record<string, string | undefined>> } = {},
): Promise<void> {
  const env = options.env ?? process.env;
  const nestRoot = await findNidoNestRoot(options.cwd ?? process.cwd());
  if (!nestRoot) return;
  // Reads fall back to an on-demand catalog refresh; a bad saved Home must not block them.
  const homePath = await resolveHomePath({ env }).catch(() => null);
  const nest = homePath ? await findRegisteredNestAt(homePath, nestRoot).catch(() => null) : null;
  // A status it can't read means the read refreshes, like a Home or Nest it can't find.
  const status =
    homePath && nest
      ? await getDaemonStatus(homePath, { env, olderMonitor: false }).catch(() => null)
      : null;
  // A monitor that says running may not have caught up with this Nest yet, as at its start.
  if (nest && status && isDaemonUpToDate(status, nest.id)) return;
  await refreshNestCatalog(nestRoot, { source: "on-demand" });
}

/**
 * The change is already saved, so ignore any error from this refresh. The next successful refresh
 * records the change.
 */
export async function refreshCatalogAfterLocalMutationFallback(
  options: { cwd?: string } = {},
): Promise<void> {
  const nestRoot = await findNidoNestRoot(options.cwd ?? process.cwd());
  if (!nestRoot) return;
  await refreshNestCatalog(nestRoot, { source: "nido-operation" }).catch(() => null);
}

/** `inputPath`, typed from `cwd`, as a path from the Nest's top folder. */
export function relativeNestPath(nestRoot: string, inputPath: string, cwd = process.cwd()): string {
  const value = relative(nestRoot, resolve(cwd, inputPath)).split(sep).join("/");
  if (value === "") return ".";
  if (value === ".." || value.startsWith("../")) {
    throw new Error(`Path is outside the current Nest: "${inputPath}"`);
  }
  return value;
}

function formatEvent(event: CatalogEvent): string {
  const suffix = `  [source=${event.source}; confidence=${event.confidence}]`;
  if (event.type === "moved") {
    return `${event.timestamp}  moved  ${event.fromPath ?? "?"} -> ${event.path ?? "?"}${event.id ? `  ${event.id}` : ""}${suffix}`;
  }
  return `${event.timestamp}  ${event.type}  ${event.path ?? event.fromPath ?? "?"}${event.id ? `  ${event.id}` : ""}${suffix}`;
}

const HISTORY_EVENT_LABELS: Record<CatalogEvent["type"], string> = {
  created: "Created",
  updated: "Updated",
  moved: "Moved",
  deleted: "Deleted",
  reappeared: "Reappeared",
  "identity-conflict": "Identity conflict",
  repair: "Repaired",
};

const HISTORY_SOURCE_LABELS: Record<CatalogEvent["source"], string> = {
  daemon: "Background monitor",
  startup: "Background monitor",
  periodic: "Background monitor",
  "on-demand": "Catalog refresh",
  "nido-operation": "Nido",
};

const HISTORY_CONFIDENCE_LABELS: Record<CatalogEvent["confidence"], string> = {
  confirmed: "Confirmed",
  observed: "Observed",
  probable: "Likely",
};

export function formatHistoryTimestamp(timestamp: string, timeZone?: string): string {
  const date = new Date(timestamp);
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  };
  if (timeZone) options.timeZone = timeZone;

  const parts = new Intl.DateTimeFormat("en-US", options).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): string => {
    const part = parts.find((candidate) => candidate.type === type);
    if (!part) throw new Error(`History timestamp is missing ${type}`);
    return part.value;
  };
  const timeZoneName = timeZone?.toUpperCase() === "UTC" ? "UTC" : value("timeZoneName");

  return `${value("month")} ${value("day")}, ${value("year")}, ${value("hour")}:${value("minute")}:${value("second")} ${value("dayPeriod")} ${timeZoneName}`;
}

function historyEventLabel(event: CatalogEvent): string {
  const label = HISTORY_EVENT_LABELS[event.type];
  if (event.type === "created" || event.type === "reappeared" || event.type === "repair") {
    return successStrong(label);
  }
  if (event.type === "identity-conflict") return dangerStrong(label);
  return heading(label);
}

function historyIcon(event: CatalogEvent, iconMode: CliIconMode): string {
  const icons = getCliIcons(iconMode);
  if (event.kind === "page") return icons.page;
  if (event.kind === "container") return icons.directory;
  if (event.kind === "file") return icons.file;
  if (event.kind === "reference") return icons.reference;
  if (event.kind === "symlink") return icons.symlink;
  return "";
}

function iconName(icon: string, name: string): string {
  if (!icon) return name;
  return icon.startsWith("[") ? `${icon} ${name}` : `${icon}${name}`;
}

function historyEventName(event: CatalogEvent, iconMode: CliIconMode): string {
  const path = event.path ?? event.fromPath ?? "?";
  const name = path === "?" ? path : posix.basename(path);
  return iconName(historyIcon(event, iconMode), name);
}

function styledHistoryPath(path: string): string {
  if (path === "?") return path;
  const directory = posix.dirname(path);
  const name = posix.basename(path);
  return directory === "." ? name : `${secondary(`${directory}/`)}${name}`;
}

function historyEventPath(event: CatalogEvent): string {
  if (event.type === "moved") {
    return `${styledHistoryPath(event.fromPath ?? "?")} ${accent("→")} ${styledHistoryPath(
      event.path ?? "?",
    )}`;
  }
  return styledHistoryPath(event.path ?? event.fromPath ?? "?");
}

export function renderHistoryView(
  events: CatalogEvent[],
  path?: string,
  options: { timeZone?: string; iconMode?: CliIconMode } = {},
): { headerLines: string[]; bodyLines: string[] } {
  const iconMode = options.iconMode ?? "auto";
  const headerLines = [
    `${heading("History")}${path ? `  ${pathStyle(path)}` : ""}`,
    secondary(`${events.length} event${events.length === 1 ? "" : "s"}`),
    "",
  ];
  const bodyLines: string[] = [];

  events.forEach((event, index) => {
    const last = index === events.length - 1;
    bodyLines.push(
      `${border("o")} ${secondary(formatHistoryTimestamp(event.timestamp, options.timeZone))}`,
    );
    bodyLines.push(
      `${border("|")}  ${historyEventLabel(event)} ${historyEventName(event, iconMode)}`,
    );
    bodyLines.push(`${border("|")}  ${historyEventPath(event)}`);
    if (event.message) bodyLines.push(`${border("|")}  ${event.message}`);
    bodyLines.push(
      `${border(last ? "`" : "|")}  ${secondary(
        `${HISTORY_SOURCE_LABELS[event.source]} · ${HISTORY_CONFIDENCE_LABELS[event.confidence]}`,
      )}${event.id ? `  ${secondary(`ID ${event.id}`)}` : ""}`,
    );
    if (!last) bodyLines.push(border("|"));
  });
  return { headerLines, bodyLines };
}

export function renderHistoryLines(
  events: CatalogEvent[],
  path?: string,
  options: { timeZone?: string; iconMode?: CliIconMode } = {},
): string[] {
  const view = renderHistoryView(events, path, options);
  return [...view.headerLines, ...view.bodyLines];
}

export type CatalogRefreshOptions = {
  /** Every Nest in the Home, from anywhere. */
  all?: boolean;
  /** The Nest with this name (its slug). */
  nest?: string;
};

export type CatalogRefreshDeps = CatalogRefreshOptions & {
  /** Inside a Nest, refreshes that Nest; anywhere else, every Nest. */
  cwd: string;
  env: Record<string, string | undefined>;
  print(line: string): void;
  printError(line: string): void;
};

/** The one Nest to refresh, or the Home whose every Nest to refresh. */
async function refreshTarget(
  deps: CatalogRefreshDeps,
): Promise<{ nestRoot: string } | { homePath: string }> {
  if (deps.all && deps.nest !== undefined) {
    throw new Error("Unable to refresh with both --all and --nest. Choose one.");
  }
  if (!deps.all && deps.nest === undefined) {
    const nestRoot = await findNidoNestRoot(deps.cwd);
    if (nestRoot) return { nestRoot };
  }
  if (deps.nest === undefined) return { homePath: await requireHomePath({ env: deps.env }) };
  return { nestRoot: (await requireNamedNest(deps.nest, deps.env)).rootPath };
}

/** `count` of `noun`: "no changes", "1 change", "3 changes". */
function countOf(count: number, noun: string): string {
  if (count === 0) return `no ${noun}s`;
  return count === 1 ? `1 ${noun}` : `${count} ${noun}s`;
}

/** What the refresh's repair did with ID records that had lost their item, as one line. */
function repairLine({
  reconnected,
  markedMissing,
}: NonNullable<CatalogRefreshResult["repair"]>): string {
  return [
    reconnected > 0 && `Reconnected ${countOf(reconnected, "ID")} to items that had moved.`,
    markedMissing > 0 && `Marked ${countOf(markedMissing, "old ID")} missing.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Print the refresh summary, any repairs to item ID records, and the changes, in that order. Report
 * each problem in Core's words without its code.
 */
function printRefreshResult(result: CatalogRefreshResult, print: (line: string) => void): void {
  print(
    result.initialized
      ? successStrong("Catalog created")
      : successStrong(`Catalog refreshed: ${countOf(result.events.length, "change")}`),
  );
  if (result.repair) print(repairLine(result.repair));
  for (const event of result.events) print(formatEvent(event));
  for (const finding of result.findings) print(danger(finding.message));
}

export async function runCatalogRefresh(deps: CatalogRefreshDeps): Promise<boolean> {
  try {
    const target = await refreshTarget(deps);
    if ("nestRoot" in target) {
      printRefreshResult(
        await refreshNestCatalog(target.nestRoot, { source: "on-demand" }),
        deps.print,
      );
      return true;
    }
    const refreshed = await refreshRegisteredNestCatalogs(target.homePath, "on-demand");
    if (refreshed.length === 0) deps.print(secondary("No Nests to refresh."));
    for (const [index, { nest, result }] of refreshed.entries()) {
      if (index > 0) deps.print("");
      deps.print(heading(nest.slug));
      printRefreshResult(result, deps.print);
    }
    return true;
  } catch (error) {
    deps.printError(
      danger(`Catalog refresh failed: ${error instanceof Error ? error.message : String(error)}`),
    );
    return false;
  }
}

export async function contentCatalogRefresh(options: CatalogRefreshOptions = {}): Promise<void> {
  const success = await runCatalogRefresh({
    ...options,
    cwd: process.cwd(),
    env: process.env,
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
  });
  if (!success) process.exitCode = 1;
}

export async function contentHistory(
  inputPath: string | undefined,
  limit = 100,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  const { print } = resultsOutput(iconMode);
  try {
    const nestRoot = await requireNestRoot();
    // History is explicitly freshness-sensitive. Refresh the catalog now even when the
    // background monitor is running so users do not need to wait for debounce.
    await refreshNestCatalog(nestRoot, { source: "on-demand" });
    const path = inputPath ? relativeNestPath(nestRoot, inputPath) : undefined;
    const events = path
      ? await readResolvedContentHistory(nestRoot, path, limit)
      : await readContentHistory(nestRoot, { limit });
    if (events.length === 0) {
      print(secondary("No content history yet."));
      return;
    }
    const view = renderHistoryView(events, path, { iconMode });
    await displayPagedOutput(view.bodyLines, {
      headerLines: view.headerLines,
      startAt: "bottom",
    });
  } catch (error) {
    console.error(
      danger(`History failed: ${error instanceof Error ? error.message : String(error)}`),
    );
    process.exitCode = 1;
  }
}

export type IdentifyCommandDeps = {
  cwd: string;
  print(line: string): void;
  printError(line: string): void;
};

export async function runIdentifyCommand(
  inputPath: string,
  deps: IdentifyCommandDeps,
): Promise<boolean> {
  try {
    const nestRoot = await requireNestRoot(deps.cwd);
    const path = relativeNestPath(nestRoot, inputPath, deps.cwd);
    const inTurn = turnsIn({
      nestRoot,
      doing: `identify \`${inputPath}\``,
      printError: deps.printError,
    });
    const result = await inTurn({ kind: "together" }, async () => {
      // A fresh walk, so a copy made since the last catalog refresh still gets its own ID.
      const idMap = await buildIdMap(nestRoot, { fresh: true });
      const ensured = await ensureItemId(nestRoot, path, { idMap });
      await refreshCatalogAfterLocalMutationFallback({ cwd: nestRoot });
      return ensured;
    });
    deps.print(`${result.created ? "Identified" : "Already identified"}: ${pathStyle(path)}`);
    deps.print(`ID: ${result.id}`);
    deps.print(`Kept in: ${result.store}`);
    return true;
  } catch (error) {
    deps.printError(
      danger(
        error instanceof NestBusyError
          ? error.message
          : `Identify failed: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return false;
  }
}

export async function contentIdentify(inputPath: string): Promise<void> {
  const success = await runIdentifyCommand(inputPath, {
    cwd: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
  });
  if (!success) process.exitCode = 1;
}

export type { DaemonCliAction };

/** `nido daemon <action>`, or without one, runs the monitor in the terminal until Ctrl+C. */
export async function daemonControl(action: DaemonCliAction | undefined): Promise<void> {
  try {
    const homePath = await requireHomePath({ env: process.env });
    if (action === undefined) {
      await runMonitorInTerminal(homePath, (line) => console.log(line));
      return;
    }
    if (action === "install") {
      const plan = await installDaemonForHome(homePath);
      console.log(
        successStrong(`Background monitor installed and running: ${pathStyle(plan.targetPath)}`),
      );
      return;
    }
    if (action === "uninstall") {
      const plan = await uninstallDaemonForHome(homePath);
      console.log(
        successStrong(`Background monitor autostart removed: ${pathStyle(plan.targetPath)}`),
      );
      return;
    }
    if (action === "restart") {
      await restartDaemonForHome(homePath);
      console.log(successStrong("Background monitor restarted."));
      return;
    }
    if (action === "stop") {
      console.log(
        (await stopDaemon(homePath))
          ? "Stopping Nido background monitor."
          : "Nido background monitor is not running.",
      );
      return;
    }
    for (const line of daemonStatusLines(await getDaemonStatus(homePath), new Date())) {
      console.log(line);
    }
  } catch (error) {
    console.error(
      danger(daemonErrorLine(action, error instanceof Error ? error.message : String(error))),
    );
    process.exitCode = 1;
  }
}

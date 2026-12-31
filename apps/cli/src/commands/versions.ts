import {
  findNidoNestRoot,
  findRegisteredNestAt,
  requireHomePath,
  type DaemonState,
} from "@nido/core";
import {
  allSavedText,
  alreadyOffText,
  alreadyOnText,
  excludedByText,
  excludedPagesText,
  firstVersionNeedsYesText,
  firstVersionProgressText,
  firstVersionQuestion,
  firstVersionRoom,
  firstVersionText,
  forgottenWriterText,
  freeBytesAt,
  type FreeBytes,
  historyLargeText,
  historyNoticeText,
  historyOffText,
  historyOnText,
  historyPauseText,
  type HistoryStatus,
  listExcludedPages,
  measureFirstVersion,
  missingFolder,
  MONITOR_NOT_INSTALLED_TEXT,
  MONITOR_STOPPED_TEXT,
  type NestHistoryFacts,
  NestSettingsError,
  noRoomForFirstVersionText,
  noExcludedPagesText,
  noRoomToPackText,
  OTHER_ACCOUNT_SAVES_TEXT,
  otherWriterText,
  ownGitText,
  ownRepositoriesText,
  pauseForSettings,
  proposedNoticeText,
  proposedPauseText,
  proposedText,
  readNestHistory,
  SAVE_FAILED_TEXT,
  savePauseText,
  SAVING_NOW_TEXT,
  startingText,
  turnedOffText,
  turnNestHistory,
  unsavedText,
} from "@nido/core/versioning";
import { getDaemonStatus } from "@nido/daemon";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { danger, secondary, warning } from "../ui/style.js";
import { durationWords } from "./daemon-status.js";
import { askToConfirm, confirmInTerminal, type DeleteCommandDeps } from "./delete.js";

/** Every `nido versions` action. */
export const VERSIONS_ACTIONS = ["on", "off", "status"] as const;
export type VersionsAction = (typeof VERSIONS_ACTIONS)[number];
export type VersionsOptions = {
  yes: boolean;
  excluded: boolean;
  /** The Nest named with `--nest`, for the commands it says to run. */
  nest: string | null;
};

export type VersionsCommandDeps = DeleteCommandDeps & {
  env: Readonly<Record<string, string | undefined>>;
  now: () => Date;
  freeBytes: FreeBytes;
  measure: typeof measureFirstVersion;
  monitor: (homePath: string) => Promise<Pick<DaemonState, "state" | "health">>;
};

type Monitor = Awaited<ReturnType<VersionsCommandDeps["monitor"]>>;

/** What a refusal says didn't work: "Unable to …: reason". */
const WHAT: Record<VersionsAction, string> = {
  on: "turn on version history",
  off: "turn off version history",
  status: "check version history",
};

/** The monitor takes its lock, and tries again, well within this time. */
const MONITOR_START_MS = 2 * 60_000;

/** The monitor notices a changed `nest.json` within 5 seconds. Until then, the status is an old one. */
const SETTINGS_NOTICED_MS = 10_000;

/** A refusal that's already worded for people. */
export class Refusal extends Error {}

export type HistoryNest = { homePath: string; nestRoot: string; facts: NestHistoryFacts };

/** The Nest around `cwd`, or a refusal. `what` is what didn't work, such as "read versions". */
export async function requireHistoryNest(
  what: string,
  { cwd, env }: Pick<VersionsCommandDeps, "cwd" | "env">,
): Promise<HistoryNest> {
  const nestRoot = await findNidoNestRoot(cwd);
  const homePath = nestRoot && (await requireHomePath({ env: { ...env } }));
  // The monitor only saves the Nests on this list.
  if (!nestRoot || !homePath || !(await findRegisteredNestAt(homePath, nestRoot))) {
    throw new Refusal(proposedText.outsideNest(what));
  }
  const facts = await readNestHistory(homePath, nestRoot);
  if (!facts) throw new Refusal(proposedText.nestUnreadable(what));
  return { homePath, nestRoot, facts };
}

export async function runVersions(
  action: VersionsAction,
  options: VersionsOptions,
  deps: VersionsCommandDeps,
): Promise<boolean> {
  const what = WHAT[action];
  try {
    const nest = await requireHistoryNest(what, deps);
    if (action === "on") return await turnOn(nest, options, deps);
    if (action === "off") return await turnOff(nest, deps);
    return await showStatus(nest, options, deps);
  } catch (error) {
    const message =
      error instanceof NestSettingsError
        ? proposedText.settingsRefused(what, error.code)
        : error instanceof Error
          ? error.message
          : String(error);
    deps.printError(danger(message));
    return false;
  }
}

/** Adds the `--nest` that was typed, so the command works from the same folder. */
export const commandFor = (command: string, { nest }: Pick<VersionsOptions, "nest">) =>
  nest === null ? command : `${command} --nest ${nest}`;

async function turnOn(
  { homePath, nestRoot, facts }: HistoryNest,
  options: VersionsOptions,
  deps: VersionsCommandDeps,
): Promise<boolean> {
  const { nestName, settings, status } = facts;
  if (settings.enabled) {
    deps.print(alreadyOnText(nestName));
    const problem = saverProblem(facts, await deps.monitor(homePath), deps.now());
    for (const line of problem ?? []) deps.print(warning(line));
    return true;
  }
  if (pauseForSettings(facts.warnings)) {
    throw new Refusal(proposedText.settingsRefused(WHAT.on, "invalid"));
  }
  // With versions from before, only what changed since then is added.
  const isFirst = (status?.lastSavedAt ?? null) === null;
  const size = isFirst ? await deps.measure(nestRoot, settings) : null;
  if (size && !(await hasRoom(size.bytes, homePath, options, deps))) return deps.interactive;
  await turnNestHistory(nestRoot, "on");

  const folder = await missingFolder(nestRoot, settings);
  const problem =
    saverProblem(
      { ...facts, settingsChangedAt: deps.now().getTime() },
      await deps.monitor(homePath),
      deps.now(),
    ) ?? (folder === null ? null : [savePauseText({ code: "private-folder-missing", folder })]);
  const isSaving = size !== null && problem === null;
  deps.print(historyOnText(nestName) + (isSaving ? ` ${firstVersionText(size)}` : ""));
  for (const line of problem ?? []) deps.print(warning(line));
  if (existsSync(join(nestRoot, ".git"))) deps.print(secondary(ownGitText(nestName)));
  return true;
}

/** Whether to go on. Without enough room it refuses, also with `--yes`. */
async function hasRoom(
  bytes: number,
  homePath: string,
  options: VersionsOptions,
  deps: VersionsCommandDeps,
): Promise<boolean> {
  const { answer, freeBytes, neededBytes } = firstVersionRoom(
    bytes,
    await deps.freeBytes(homePath),
  );
  if (answer === "refuse") {
    throw new Refusal(noRoomForFirstVersionText(neededBytes - (freeBytes ?? 0)));
  }
  if (answer === "fits" || options.yes) return true;
  const question =
    freeBytes === null
      ? proposedText.questionWithoutFreeSpace(bytes)
      : firstVersionQuestion(bytes, freeBytes);
  const refusal = firstVersionNeedsYesText(bytes, commandFor("nido versions on --yes", options));
  return (await confirmInTerminal(question, refusal, deps)) === "yes";
}

async function turnOff(
  { nestRoot, facts }: HistoryNest,
  deps: VersionsCommandDeps,
): Promise<boolean> {
  if (!facts.settings.enabled) {
    deps.print(alreadyOffText(facts.nestName));
    return true;
  }
  await turnNestHistory(nestRoot, "off");
  deps.print(turnedOffText(facts.nestName));
  return true;
}

async function showStatus(
  { homePath, nestRoot, facts }: HistoryNest,
  options: VersionsOptions,
  deps: VersionsCommandDeps,
): Promise<boolean> {
  // A Nest that was turned off keeps its last status.
  if (!facts.settings.enabled) {
    deps.print(historyOffText(facts.nestName));
    return true;
  }
  if (options.excluded) {
    const excluded = await listExcludedPages(nestRoot, facts.settings);
    if (excluded.size === 0) deps.print(noExcludedPagesText(facts.nestName));
    for (const [file, pages] of excluded) {
      deps.print(excludedByText(file));
      for (const page of pages) deps.print(`  ${page}`);
    }
    return true;
  }
  const monitor = await deps.monitor(homePath);
  for (const line of statusLines(facts, monitor, deps.now(), options)) deps.print(line);
  return true;
}

/** Why no monitor saves this Nest at all, or null when one does or is about to. */
function saverProblem(
  { writer, settingsChangedAt }: Pick<NestHistoryFacts, "writer" | "settingsChangedAt">,
  { state, health }: Monitor,
  now: Date,
): string[] | null {
  if (writer.status === "this-computer") return null;
  if (writer.status === "unknown") return [proposedText.unreadableWriter];
  if (writer.status === "other-computer") {
    const { deviceName } = writer;
    return deviceName === null
      ? [proposedText.namelessWriter]
      : [otherWriterText(deviceName), forgottenWriterText(deviceName)];
  }
  if (state === "not-installed") return [MONITOR_NOT_INSTALLED_TEXT];
  if (state !== "running") return [MONITOR_STOPPED_TEXT];
  // It has no lock and so no status to say why in. It can't write there, most likely.
  const since = Math.max(settingsChangedAt, Date.parse(health?.startedAt ?? "") || 0);
  return now.getTime() - since > MONITOR_START_MS
    ? [proposedPauseText("write-denied") ?? SAVE_FAILED_TEXT]
    : null;
}

/** What `nido versions status` prints for a Nest that has version history on. */
export function statusLines(
  facts: NestHistoryFacts,
  monitor: Monitor,
  now: Date,
  options: VersionsOptions,
): string[] {
  const { status, writer } = facts;
  const problem = saverProblem(facts, monitor, now);
  if (problem) return problem.map(warning);
  // Until the monitor has the lock and has seen the settings, the status is an old one.
  const isOutdated =
    status !== null &&
    facts.settingsChangedAt > Date.parse(status.updatedAt) &&
    now.getTime() - facts.settingsChangedAt < SETTINGS_NOTICED_MS;
  if (!status || writer.status === "none" || isOutdated) {
    return [status?.lastSavedAt ? proposedText.savingSoon : startingText(facts.nestName)];
  }
  const lines = [stateLine(facts, status, now), ...noticeLines(facts, status).map(warning)];
  if (status.excludedPages > 0) {
    const command = commandFor("nido versions status --excluded", options);
    lines.push(excludedPagesText(status.excludedPages, command));
  }
  const repositories = facts.repositories?.length ?? status.repositories;
  if (repositories > 0) lines.push(ownRepositoriesText(repositories, facts.repositories !== null));
  for (const path of facts.repositories ?? []) lines.push(`  ${path}`);
  if (writer.status === "this-computer" && writer.pid !== monitor.health?.pid) {
    lines.push(secondary(OTHER_ACCOUNT_SAVES_TEXT));
  }
  return lines;
}

function stateLine(facts: NestHistoryFacts, status: HistoryStatus, now: Date): string {
  const { state, pause, firstVersion, lastSavedAt, nextSaveAt } = status;
  if (state === "paused" && pause) {
    if (pause.code !== "private-folder-missing") {
      return warning(
        historyPauseText(pause.code) ?? proposedPauseText(pause.code) ?? SAVE_FAILED_TEXT,
      );
    }
    // It may be back since. The next save then goes on.
    const folder = facts.missingPrivateFolder;
    if (folder !== null) return warning(savePauseText({ code: "private-folder-missing", folder }));
  }
  if (state === "saving") {
    if (firstVersion) return firstVersionProgressText(firstVersion);
    return lastSavedAt === null ? startingText(facts.nestName) : SAVING_NOW_TEXT;
  }
  if (state === "saved" && lastSavedAt !== null) {
    return allSavedText(durationWords(Math.max(0, now.getTime() - Date.parse(lastSavedAt))));
  }
  if (lastSavedAt === null) return startingText(facts.nestName);
  const wait = nextSaveAt === null ? 0 : Date.parse(nextSaveAt) - now.getTime();
  return wait > 0 ? unsavedText(Math.max(1, Math.round(wait / 60_000))) : proposedText.savingSoon;
}

function noticeLines({ nestName }: NestHistoryFacts, { notices }: HistoryStatus): string[] {
  return notices.flatMap(({ code, place, sizeBytes, limitBytes, neededBytes, freeBytes }) => {
    if (code === "history-large" && sizeBytes !== undefined && limitBytes !== undefined) {
      return [historyLargeText(nestName, sizeBytes, limitBytes)];
    }
    if (code === "no-room-to-pack" && neededBytes !== undefined && freeBytes !== undefined) {
      return [noRoomToPackText(nestName, neededBytes - freeBytes)];
    }
    return historyNoticeText(code) ?? proposedNoticeText(code, place) ?? [];
  });
}

/** Runs `nido versions <action>` in this process's folder, setting the exit code when it fails. */
export async function versions(action: VersionsAction, options: VersionsOptions): Promise<void> {
  const ok = await runVersions(action, options, {
    cwd: process.cwd(),
    env: process.env,
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    confirm: askToConfirm,
    now: () => new Date(),
    freeBytes: freeBytesAt,
    measure: measureFirstVersion,
    monitor: (homePath) => getDaemonStatus(homePath, { olderMonitor: false }),
  });
  if (!ok) process.exitCode = 1;
}

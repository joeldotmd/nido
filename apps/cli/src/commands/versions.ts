import {
  findNidoNestRoot,
  findRegisteredNestAt,
  processAccount,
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
  findReplacedFolder,
  findReplacedStatusFolder,
  firstVersionText,
  forgottenWriterText,
  freeBytesAt,
  type FreeBytes,
  historyLargeText,
  filesUnreadableText,
  nestFileBusyText,
  nestFileDeniedText,
  nestUnreadableText,
  noAccessToFolderText,
  notAFolderText,
  ownerName,
  unknownWriterText,
  unregisteredNestText,
  versionsDamagedText,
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
  nestFileMistakeText,
  noAccessText,
  noExcludedPagesText,
  noRoomToPackText,
  OTHER_ACCOUNT_SAVES_TEXT,
  outsideNestText,
  otherWriterText,
  ownGitText,
  ownRepositoriesText,
  pauseForSettings,
  readNestFileMistake,
  readNestHistory,
  SAVE_FAILED_TEXT,
  savePauseText,
  SAVING_NOW_TEXT,
  startingText,
  statusFolderText,
  turnedOffText,
  turnNestHistory,
  unsavedText,
} from "@nido/core/versioning";
import { getDaemonStatus } from "@nido/daemon";
import { existsSync } from "node:fs";
import { access, constants, lstat, stat } from "node:fs/promises";
import { userInfo } from "node:os";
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
  accountOf: typeof processAccount;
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
  command: string,
  { cwd, env }: Pick<VersionsCommandDeps, "cwd" | "env">,
): Promise<HistoryNest> {
  const nestRoot = await findNidoNestRoot(cwd);
  if (!nestRoot) throw new Refusal(outsideNestText(what, command));
  const homePath = await requireHomePath({ env: { ...env } });
  // The monitor only saves the Nests on this list.
  if (!(await findRegisteredNestAt(homePath, nestRoot))) {
    throw new Refusal(unregisteredNestText(what));
  }
  const facts = await readNestHistory(homePath, nestRoot);
  if (!facts) throw await nestFileRefusal(what, nestRoot);
  return { homePath, nestRoot, facts };
}

async function nestFileRefusal(what: string, nestRoot: string): Promise<Refusal> {
  const mistake = await readNestFileMistake(nestRoot);
  return mistake
    ? new Refusal(nestFileMistakeText(what, mistake))
    : await deniedRefusal(what, "read", nestRoot);
}

async function deniedRefusal(
  what: string,
  action: "read" | "change",
  nestRoot: string,
): Promise<Refusal> {
  const owner = await ownerName(join(nestRoot, ".nido", "nest.json"));
  return new Refusal(
    nestFileDeniedText(what, action, owner === userInfo().username ? null : owner),
  );
}

export async function runVersions(
  action: VersionsAction,
  options: VersionsOptions,
  deps: VersionsCommandDeps,
): Promise<boolean> {
  const what = WHAT[action];
  try {
    const nest = await requireHistoryNest(what, `nido versions ${action}`, deps);
    if (action === "on") return await turnOn(nest, options, deps);
    if (action === "off") return await turnOff(nest, deps);
    return await showStatus(nest, options, deps);
  } catch (error) {
    deps.printError(danger(error instanceof Error ? error.message : String(error)));
    return false;
  }
}

async function turn(to: "on" | "off", nestRoot: string): Promise<void> {
  try {
    await turnNestHistory(nestRoot, to);
  } catch (error) {
    if (!(error instanceof NestSettingsError)) throw error;
    if (error.code === "invalid") throw await nestFileRefusal(WHAT[to], nestRoot);
    if (error.code === "busy") throw new Refusal(nestFileBusyText(WHAT[to]));
    throw await deniedRefusal(WHAT[to], "change", nestRoot);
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
    const problem = await saverProblem(homePath, facts, await deps.monitor(homePath), deps);
    for (const line of problem ?? []) deps.print(warning(line));
    return true;
  }
  if (pauseForSettings(facts.warnings)) {
    throw await nestFileRefusal(WHAT.on, nestRoot);
  }
  // With versions from before, only what changed since then is added.
  const isFirst = (status?.lastSavedAt ?? null) === null;
  const size = isFirst ? await deps.measure(nestRoot, settings) : null;
  if (size && !(await hasRoom(size.bytes, homePath, options, deps))) return deps.interactive;
  await turn("on", nestRoot);

  const folder = await missingFolder(nestRoot, settings);
  const problem =
    (await saverProblem(
      homePath,
      { ...facts, settingsChangedAt: deps.now().getTime() },
      await deps.monitor(homePath),
      deps,
    )) ?? (folder === null ? null : [savePauseText({ code: "private-folder-missing", folder })]);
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
  const question = firstVersionQuestion(bytes, freeBytes);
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
  await turn("off", nestRoot);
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
  for (const line of await statusLines(homePath, facts, monitor, options, deps)) deps.print(line);
  return true;
}

/** Why no monitor saves this Nest at all, or null when one does or is about to. */
async function saverProblem(
  homePath: string,
  {
    nestId,
    writer,
    settingsChangedAt,
  }: Pick<NestHistoryFacts, "nestId" | "writer" | "settingsChangedAt">,
  monitor: Monitor,
  deps: VersionsCommandDeps,
): Promise<readonly string[] | null> {
  const { state, health } = monitor;
  if (writer.status === "this-computer") {
    // In each case, the monitor can't write a status that says so.
    return (
      (await readOnlyDisk(homePath)) ??
      (await fullDisk(homePath, deps)) ??
      (await otherOwner(homePath, writer.pid, monitor, deps))
    );
  }
  if (writer.status === "unknown") {
    return [unknownWriterText(join(homePath, ".nido", "versioning", "writer.lock"))];
  }
  if (writer.status === "other-computer") {
    const { deviceName } = writer;
    const text = otherWriterText(deviceName);
    return deviceName === null ? [text] : [text, forgottenWriterText(deviceName)];
  }
  if (state === "not-installed") return [MONITOR_NOT_INSTALLED_TEXT];
  if (state !== "running") return [MONITOR_STOPPED_TEXT];
  // It has no lock, and so no status to say why in.
  const since = Math.max(settingsChangedAt, Date.parse(health?.startedAt ?? "") || 0);
  if (deps.now().getTime() - since <= MONITOR_START_MS) return null;
  return (
    replacedText(await findReplacedFolder(homePath, nestId)) ??
    (await readOnlyDisk(homePath)) ??
    (await fullDisk(homePath, deps)) ??
    (await noAccess(homePath, monitor, deps)) ?? [SAVE_FAILED_TEXT]
  );
}

const replacedText = (replaced: Awaited<ReturnType<typeof findReplacedFolder>>) =>
  replaced && [notAFolderText(replaced.path, replaced.found)];

async function fullDisk(
  homePath: string,
  { freeBytes }: VersionsCommandDeps,
): Promise<string[] | null> {
  const text = (await freeBytes(homePath)) === 0 ? historyPauseText("storage-full") : null;
  return text === null ? null : [text];
}

/** The folder went to another account while the monitor ran. */
async function otherOwner(
  homePath: string,
  pid: number,
  monitor: Monitor,
  deps: VersionsCommandDeps,
): Promise<readonly string[] | null> {
  const found = await lstat(join(homePath, ".nido", "versioning", "status")).catch(() => null);
  // Anything else there isn't the monitor's folder, which the status names.
  if (!found?.isDirectory()) return null;
  const account = await deps.accountOf(pid);
  if (!account || account.id === found.uid) return null;
  return noAccess(homePath, monitor, deps, pid);
}

async function readOnlyDisk(homePath: string): Promise<string[] | null> {
  const error = await access(homePath, constants.W_OK).then(
    () => null,
    (reason: unknown) => reason,
  );
  const isReadOnly = error instanceof Error && "code" in error && error.code === "EROFS";
  const text = isReadOnly ? historyPauseText("read-only") : null;
  return text === null ? null : [text];
}

/** Null when the monitor's account owns the folder, unless a save was denied. */
async function noAccess(
  homePath: string,
  { health }: Monitor,
  { accountOf }: VersionsCommandDeps,
  /** The process whose save was denied. Without one, no monitor saves yet. */
  deniedPid: number | null = null,
): Promise<readonly string[] | null> {
  const folder = join(homePath, ".nido", "versioning");
  const pid = deniedPid ?? health?.pid;
  const account = pid === undefined ? null : await accountOf(pid);
  if (!account) return [noAccessToFolderText(folder)];
  const found = await stat(folder).catch(() => null);
  if (deniedPid === null && found?.uid === account.id) return null;
  const change = found ? "chown -R" : "install -d -o";
  return noAccessText(`sudo ${change} ${account.name} ${shellWord(folder)}`);
}

/** As one word in a terminal. Quotes it only if it needs that. */
export const shellWord = (text: string) =>
  /^[\w./-]+$/u.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

/** What `nido versions status` prints for a Nest that has version history on. */
async function statusLines(
  homePath: string,
  facts: NestHistoryFacts,
  monitor: Monitor,
  options: VersionsOptions,
  deps: VersionsCommandDeps,
): Promise<string[]> {
  const now = deps.now();
  const { status, writer } = facts;
  // Another account's monitor can be the one that saves here.
  const isDenied = ["write-denied", "wrong-owner"].includes(status?.pause?.code ?? "");
  const deniedPid = isDenied && writer.status === "this-computer" ? writer.pid : null;
  const problem =
    (await saverProblem(homePath, facts, monitor, deps)) ??
    (deniedPid === null ? null : await noAccess(homePath, monitor, deps, deniedPid)) ??
    (status?.pause?.code === "folder-invalid" && writer.status === "this-computer"
      ? replacedText(await findReplacedFolder(homePath, facts.nestId))
      : null);
  if (problem) return problem.map(warning);
  const replaced =
    writer.status === "this-computer" ? await findReplacedStatusFolder(homePath) : null;
  if (replaced) throw new Refusal(statusFolderText(replaced.path, replaced.found));
  // Until the monitor has the lock and has seen the settings, the status is an old one.
  const isOutdated =
    status !== null &&
    facts.settingsChangedAt > Date.parse(status.updatedAt) &&
    now.getTime() - facts.settingsChangedAt < SETTINGS_NOTICED_MS;
  if (!status || writer.status === "none" || isOutdated) {
    return [status?.lastSavedAt ? SAVING_NOW_TEXT : startingText(facts.nestName)];
  }
  // Two texts name the account that saves.
  const account = writer.status === "this-computer" ? await deps.accountOf(writer.pid) : null;
  const saver = account?.name ?? null;
  const lines = [
    stateLine(facts, status, saver, now),
    ...noticeLines(homePath, facts, status, saver).map(warning),
  ];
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

function stateLine(
  facts: NestHistoryFacts,
  status: HistoryStatus,
  saver: string | null,
  now: Date,
): string {
  const { state, pause, firstVersion, lastSavedAt, nextSaveAt } = status;
  if (state === "paused" && pause) {
    if (pause.code === "read-denied") return warning(nestUnreadableText(facts.nestName, saver));
    if (pause.code !== "private-folder-missing") {
      return warning(historyPauseText(pause.code) ?? SAVE_FAILED_TEXT);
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
  return wait > 0 ? unsavedText(Math.max(1, Math.round(wait / 60_000))) : SAVING_NOW_TEXT;
}

function noticeLines(
  homePath: string,
  { nestName, unread }: NestHistoryFacts,
  { notices }: HistoryStatus,
  saver: string | null,
): string[] {
  const damaged = notices.flatMap(({ code, place }) =>
    code === "history-set-aside" && place !== undefined
      ? [join(homePath, ".nido", "versioning", ...place.split("/"))]
      : [],
  );
  const lines = notices.flatMap(({ code, sizeBytes, limitBytes, neededBytes, freeBytes }) => {
    if (code === "history-large" && sizeBytes !== undefined && limitBytes !== undefined) {
      return [historyLargeText(nestName, sizeBytes, limitBytes)];
    }
    if (code === "no-room-to-pack" && neededBytes !== undefined && freeBytes !== undefined) {
      return [noRoomToPackText(nestName, neededBytes - freeBytes)];
    }
    // With an empty list, a save just read those files and the status is a moment behind.
    if (code === "files-unreadable" && unread?.paths.length !== 0) {
      const files = unread?.isEveryFile ? unread.paths.length : null;
      const paths = (unread?.paths ?? []).map((path) => `  ${path}`);
      return [filesUnreadableText(files, saver, unread !== null), ...paths];
    }
    return historyNoticeText(code) ?? [];
  });
  return damaged.length === 0 ? lines : [...lines, ...versionsDamagedText(nestName, damaged)];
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
    accountOf: processAccount,
  });
  if (!ok) process.exitCode = 1;
}

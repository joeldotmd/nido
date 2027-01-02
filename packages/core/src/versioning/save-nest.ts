import { rm } from "node:fs/promises";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { withSignal, type GitRunner } from "../git/git-runner.js";
import { readNestMetadata } from "../nests/nest-details.js";
import { createId } from "../utils/id.js";
import { gitIgnoreCheck, trackedIgnoredFiles } from "./git-ignore-check.js";
import { heldBackPaths } from "./held-back.js";
import { HISTORY_BRANCH, openHistory, withHistoryLock } from "./history-store.js";
import { addToLookup } from "./lookup-file.js";
import {
  listChangeRecords,
  listChangesSince,
  listRunningChanges,
  mergeChanges,
  type RunningChange,
} from "./running-changes.js";
import {
  buildSaveFileList,
  countFiles,
  fileFacts,
  isKept,
  nodeSaveFileSystem,
  sameFileFacts,
  type FileFacts,
  type SaveFileList,
  type SaveWarning,
} from "./save-file-list.js";
import { buildSaveMessage, leftFiles, textFor, type SaveText } from "./save-message.js";
import { pauseForMissingFolder, pauseForSettings, type SavePause } from "./save-pause.js";
import {
  historyOf,
  isInside,
  isInsideAny,
  RECORDS_FOLDER,
  type HistoryKind,
} from "./save-rules.js";
import { prepareSnapshot, type PreparedSnapshot } from "./save-snapshot.js";
import {
  parseVersionHistorySettings,
  type SettingWarning,
  type VersionHistorySettings,
} from "./version-history-settings.js";
import type { VersioningContext } from "./versioning-context.js";
import { VersioningError, versioningFailure } from "./versioning-errors.js";
import {
  nestHistoryPaths,
  type HistoryPaths,
  type LookedUpHistoryPaths,
  type NestHistoryPaths,
} from "./versioning-paths.js";

/** How much of a save's files was read so far. A file for both histories counts twice. */
export type SaveProgress = { files: number; totalFiles: number; bytes: number; totalBytes: number };

export type SaveNestInput = SaveText & {
  nestRoot: string;
  /**
   * Saves only these Nest paths, each with everything inside. Every other file keeps its last
   * saved copy, Nido's own records included, so name those too. The whole Nest when left out.
   */
  paths?: readonly string[] | undefined;
  /**
   * The IDs of changes that ran for so long that the Nest is saved anyway. Their own paths keep
   * their last saved copies. If such a change doesn't name its paths, everything is saved.
   */
  overdueChanges?: ReadonlySet<string> | undefined;
  /** Cancels the save, also for a time limit. Versions being written are still finished. */
  signal?: AbortSignal | undefined;
  /** Saving takes longer with it, because Git starts more often. */
  onProgress?: ((progress: SaveProgress) => void) | undefined;
  /**
   * Gets the new place of a damaged history right after it was moved. Tell the user from here: if
   * the save then fails, no result names the place, and the next save finds a fresh history.
   */
  onSetAside?: ((path: string) => void) | undefined;
};

export type HistorySaveResult =
  | { status: "saved"; version: string }
  | { status: "unchanged" }
  /** The Nest has never had a device-only file. */
  | { status: "absent" };

export type SaveNestResult = SaveOutcome & {
  /** Where damaged histories were moved to. */
  setAside: string[];
};

type SaveOutcome =
  | {
      status: "done";
      main: HistorySaveResult;
      deviceOnly: HistorySaveResult;
      /** Changes whose paths kept their last saved copies. Save those paths again later. */
      heldBack: RunningChange[];
      warnings: SaveWarning[];
      skipped: SaveFileList["skipped"];
      repositories: SaveFileList["repositories"];
      /** A lookup file misses versions. `repairLookups` adds them. */
      isLookupBehind: boolean;
    }
  /** Nothing was saved. `savePauseText` has the sentence for users. */
  | { status: "paused"; pause: SavePause }
  /** Nothing was saved, because a version could hold half of these changes. Try again later. */
  | { status: "change-running"; changes: RunningChange[] }
  /**
   * Nothing was saved: `paths` was given, but the rest can't stay as it is. A history has no
   * version yet, or a folder became private and its other files are still in the main history.
   */
  | { status: "whole-save-needed" };

/** How often a save starts over because a big change or an ID record got in between. */
const ATTEMPTS = 3;

type Attempt = SaveOutcome | { status: "start-over" };

/**
 * Saves a Nest as a version in its main history and, for device-only files, one in its device-only
 * history. A history whose files didn't change gets a version only for a name or a note.
 *
 * It doesn't look at the setting `enabled`: the caller decides whether the Nest is saved at all.
 */
export async function saveNestHistory(
  context: VersioningContext,
  input: SaveNestInput,
): Promise<SaveNestResult> {
  const { id } = await readNest(input.nestRoot);
  const paths = nestHistoryPaths(context.homePath, id);
  const git = withSignal(context.git, input.signal);
  const setAside: string[] = [];
  const open = async ({ gitDir }: HistoryPaths) => {
    await openHistory(git, gitDir, context.now(), (path) => {
      setAside.push(path);
      input.onSetAside?.(path);
    });
  };
  return withHistoryLock(paths.lock, { signal: input.signal }, async () => {
    for (let attempt = 1; ; attempt += 1) {
      input.signal?.throwIfAborted();
      const hadDeviceOnly = await exists(paths.deviceOnly);
      try {
        const result = await trySave(context, input, paths, open, attempt === ATTEMPTS);
        if (result.status !== "start-over") return { ...result, setAside };
      } finally {
        if (!hadDeviceOnly) await removeWithoutVersion(context.git, paths.deviceOnly);
      }
    }
  });
}

async function trySave(
  context: VersioningContext,
  input: SaveNestInput,
  histories: NestHistoryPaths,
  open: (history: HistoryPaths) => Promise<void>,
  isLast: boolean,
): Promise<Attempt> {
  const { nestRoot, paths, signal } = input;
  const git = withSignal(context.git, signal);
  const { id: nestId, settings, warnings: settingWarnings } = await readNest(nestRoot);
  const home = { homePath: context.homePath, nestId };
  const settingsPause = pauseForSettings(settingWarnings);
  if (settingsPause) return { status: "paused", pause: settingsPause };

  const storagePath = join(histories.main.gitDir, "..");
  const overdue = input.overdueChanges ?? new Set<string>();
  // The records first: a change that ends in between counts as new below.
  const recordsBefore = await listChangeRecords(nestRoot);
  const running = await listRunningChanges(nestRoot, home);
  if (running.some(({ id }) => !overdue.has(id))) {
    return { status: "change-running", changes: running };
  }

  await open(histories.main);
  const hasDeviceOnly = await exists(histories.deviceOnly);
  if (hasDeviceOnly) await open(histories.deviceOnly);
  const savedMain = await savedPaths(git, histories.main);
  const savedDeviceOnly = hasDeviceOnly ? await savedPaths(git, histories.deviceOnly) : [];
  if (paths && (savedMain === null || savedDeviceOnly === null)) {
    return { status: "whole-save-needed" };
  }

  const list = await buildSaveFileList({
    nestRoot,
    settings,
    isIgnored: gitIgnoreCheck(git, histories.main.gitDir),
    trackedIgnored: (root, gitName) => trackedIgnoredFiles(git, root, gitName),
    lastVersion: new Map(
      [...(savedMain ?? []), ...(savedDeviceOnly ?? [])].map((path) => [path, null]),
    ),
    paths,
  }).catch((error: unknown) => {
    throw versioningFailure(error, storagePath);
  });
  signal?.throwIfAborted();
  const folderPause = pauseForMissingFolder(list.warnings);
  if (folderPause) return { status: "paused", pause: folderPause };

  const belongsTo = (path: string) => historyOf(path, settings, list.privateRecords);
  // Still in the main history from before the settings changed.
  const nowPrivate = (savedMain ?? []).filter((path) => belongsTo(path) === "device-only");
  if (paths) {
    const named = new Set(paths);
    const isLeftBehind = (path: string) =>
      // The list didn't read these ID records, so it can't tell where they belong.
      !isInside(path, RECORDS_FOLDER) && !isInsideAny(path, named);
    if (nowPrivate.some(isLeftBehind)) return { status: "whole-save-needed" };
  }

  const texts = {
    main: textFor("main", input, settings),
    deviceOnly: textFor("device-only", input, settings),
  };
  const savesDeviceOnly = hasDeviceOnly || list.deviceOnly.size > 0 || texts.deviceOnly.hasOwnText;
  // A history without a version would ask for a whole save, so its first one can be empty.
  if (!hasDeviceOnly || savedDeviceOnly === null) texts.deviceOnly.hasOwnText = true;
  if (savesDeviceOnly && !hasDeviceOnly) await open(histories.deviceOnly);

  // The device-only history keeps a file that became public until the main one has it. Give it
  // the current copy meanwhile, so an old one never counts as the last if the file is private again.
  const inMain = new Set(savedMain);
  const nowPublic = (savedDeviceOnly ?? []).flatMap((path): [string, FileFacts][] => {
    const facts = inMain.has(path) ? undefined : list.main.get(path);
    return facts ? [[path, facts]] : [];
  });
  const wantedDeviceOnly = new Map([...list.deviceOnly, ...nowPublic]);

  const total = countFiles(list.main, savesDeviceOnly ? wantedDeviceOnly : new Map());
  const totals = { totalFiles: total.files, totalBytes: total.bytes };
  const { onProgress } = input;
  onProgress?.({ files: 0, bytes: 0, ...totals });
  const before = { main: { files: 0, bytes: 0 }, "device-only": countFiles(list.main) };

  const changedRecords = new Set<string>();
  const prepare = (history: HistoryPaths, kind: HistoryKind, wanted: Map<string, FileFacts>) =>
    prepareSnapshot({
      // Without the signal, or a cancel would also stop `write`.
      git: context.git,
      history,
      workTree: nestRoot,
      wanted,
      keep: keepRule(kind, list, settings, paths, inMain),
      describe: describeListed(nestRoot, wanted, settings, changedRecords),
      now: context.now(),
      freeBytes: context.freeBytes,
      signal,
      onProgress:
        onProgress &&
        ((files, bytes) =>
          onProgress({
            files: before[kind].files + files,
            bytes: before[kind].bytes + bytes,
            ...totals,
          })),
    });
  const prepared: PreparedSnapshot[] = [];
  try {
    const main = await prepare(histories.main, "main", list.main);
    prepared.push(main);
    let deviceOnly = savesDeviceOnly
      ? await prepare(histories.deviceOnly, "device-only", wantedDeviceOnly)
      : null;
    if (deviceOnly) prepared.push(deviceOnly);

    // Nothing is in a version yet, so a change that got in between can still be kept out.
    const seen = await listChangesSince(nestRoot, home, recordsBefore);
    const inBetween = seen.filter(({ id }) => !overdue.has(id));
    if (inBetween.length > 0 || changedRecords.size > 0) {
      if (!isLast) return { status: "start-over" };
      if (inBetween.some((change) => change.paths === null)) {
        return { status: "change-running", changes: inBetween };
      }
    }
    // What ran at the start may name fewer paths once it's done.
    const heldBack = mergeChanges([...running, ...seen]).filter((change) => change.paths !== null);
    let isPutBack = (_path: string) => false;
    if (heldBack.length > 0 || changedRecords.size > 0) {
      const isHeldBack = await heldBackPaths(nestRoot, heldBack, list);
      isPutBack = (path) => changedRecords.has(path) || isHeldBack(path);
      await main.putBack((path) => isPutBack(path) && belongsTo(path) === "main");
    }

    // A private file that only has its last saved copy moves with that copy.
    const unreadable = new Set(
      prepared.flatMap(({ warnings }) =>
        warnings.filter(({ reason }) => reason === "unreadable").map(({ path }) => path),
      ),
    );
    const hasOnlyLastCopy = (path: string) =>
      isPutBack(path) || unreadable.has(path) || isKept(list, path);
    const inDeviceOnly = new Set(savedDeviceOnly);
    const becomesPrivate = new Set(
      nowPrivate.filter((path) => hasOnlyLastCopy(path) && !inDeviceOnly.has(path)),
    );
    if (heldBack.length > 0 || changedRecords.size > 0) await deviceOnly?.putBack(isPutBack);
    if (!deviceOnly && becomesPrivate.size > 0) {
      await open(histories.deviceOnly);
      deviceOnly = await prepare(histories.deviceOnly, "device-only", wantedDeviceOnly);
      prepared.push(deviceOnly);
    }
    await deviceOnly?.copyFrom(histories.main, becomesPrivate);

    const written = await writeVersions(context, {
      list: {
        ...list,
        deviceOnly: { has: (path) => list.deviceOnly.has(path) || becomesPrivate.has(path) },
      },
      settings,
      texts,
      signal,
      main,
      deviceOnly,
    });
    const isLookupBehind = !(await addToLookups(git, [
      [histories.main, written.main],
      [histories.deviceOnly, written.deviceOnly],
    ]));
    const warnings = [
      ...list.warnings,
      ...main.warnings,
      // Both read a file that became public, so it can be in both lists.
      ...(deviceOnly?.warnings.filter(({ path }) => !list.main.has(path)) ?? []),
      ...[...changedRecords].map((path): SaveWarning => ({ path, reason: "changing" })),
    ];
    return {
      status: "done",
      ...written,
      heldBack,
      warnings: warnings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      skipped: list.skipped,
      repositories: list.repositories,
      isLookupBehind,
    };
  } finally {
    for (const snapshot of prepared) await snapshot.discard();
  }
}

/** Builds both messages first, because a save that's being written is no longer cancelled. */
async function writeVersions(
  { device }: VersioningContext,
  save: {
    list: Parameters<typeof leftFiles>[2];
    settings: VersionHistorySettings;
    texts: Record<"main" | "deviceOnly", ReturnType<typeof textFor>>;
    signal: AbortSignal | undefined;
    main: PreparedSnapshot;
    deviceOnly: PreparedSnapshot | null;
  },
): Promise<{ main: HistorySaveResult; deviceOnly: HistorySaveResult }> {
  const { list, settings, texts } = save;
  const id = createId();
  const message = async (snapshot: PreparedSnapshot, kind: HistoryKind, text: SaveText) =>
    buildSaveMessage(text, {
      id,
      device,
      left: leftFiles(await snapshot.removedPaths(), kind, list, settings),
    });
  const mainMessage = await message(save.main, "main", texts.main);
  const deviceOnlyMessage =
    save.deviceOnly && (await message(save.deviceOnly, "device-only", texts.deviceOnly));
  save.signal?.throwIfAborted();

  const write = async (
    snapshot: PreparedSnapshot,
    text: string,
    evenIfUnchanged: boolean,
  ): Promise<HistorySaveResult> => {
    const result = await snapshot.write({ message: text, evenIfUnchanged });
    return result.status === "saved"
      ? { status: "saved", version: result.version }
      : { status: "unchanged" };
  };
  // The device-only version first: it takes over private files before the main history drops them.
  // Files that became public stay in it until the main history has them, see `keepRule`.
  const deviceOnly: HistorySaveResult =
    save.deviceOnly && deviceOnlyMessage !== null
      ? await write(save.deviceOnly, deviceOnlyMessage, texts.deviceOnly.hasOwnText)
      : { status: "absent" };
  const main = await write(save.main, mainMessage, texts.main.hasOwnText);
  return { main, deviceOnly };
}

/** Never fails the save: the versions count, and the lookup files can be read from them later. */
async function addToLookups(
  git: GitRunner,
  saved: [LookedUpHistoryPaths, HistorySaveResult][],
): Promise<boolean> {
  let isDone = true;
  for (const [history, { status }] of saved) {
    if (status !== "saved") continue;
    isDone = (await addToLookup(git, history).catch(() => false)) && isDone;
  }
  return isDone;
}

async function readNest(nestRoot: string): Promise<{
  id: string;
  settings: VersionHistorySettings;
  warnings: SettingWarning[];
}> {
  const metadata = await readNestMetadata(nestRoot);
  if (metadata === null) throw new VersioningError("nest-invalid", { path: nestRoot });
  return { id: metadata.id, ...parseVersionHistorySettings(metadata.versionHistory) };
}

const exists = async ({ gitDir }: HistoryPaths) => (await nodeFileSystem.stat(gitDir)) !== null;

/**
 * Removes a history that a save created and then didn't write to, because it stopped or started
 * over. A history without a version would make every limited save ask for a whole one.
 */
async function removeWithoutVersion(git: GitRunner, history: HistoryPaths): Promise<void> {
  try {
    if ((await exists(history)) && (await savedPaths(git, history)) === null) {
      await rm(history.gitDir, { recursive: true, force: true });
    }
  } catch {
    // One whole save gives the history its first version.
  }
}

/** The files in a history's newest version, or null when it has no version yet. */
async function savedPaths(git: GitRunner, { gitDir }: HistoryPaths): Promise<string[] | null> {
  try {
    const branch = await git.run(["for-each-ref", HISTORY_BRANCH], { gitDir });
    if (branch.stdout.length === 0) return null;
    const files = await git.run(["ls-tree", "-r", "-z", "--name-only", HISTORY_BRANCH], { gitDir });
    return files.stdout.toString("utf8").split("\0").filter(Boolean);
  } catch (error) {
    throw versioningFailure(error, join(gitDir, ".."));
  }
}

/**
 * Which files of the last version stay as they are. A private file never stays in the main history.
 *
 * A file that became public can stay in the device-only one: until the main history has it, or
 * while it isn't read, because its last copy was saved while it was private.
 */
function keepRule(
  kind: HistoryKind,
  list: SaveFileList,
  settings: VersionHistorySettings,
  paths: readonly string[] | undefined,
  savedMain: ReadonlySet<string>,
): (path: string) => boolean {
  const named = paths && new Set(paths);
  return (path) => {
    const isOutside = named !== undefined && !isInsideAny(path, named);
    // The list only read the ID records it was asked for, so it can't tell which others are private.
    if (isOutside && isInside(path, RECORDS_FOLDER)) return true;
    const keepsLastCopy = isOutside || isKept(list, path);
    return kind === "main"
      ? keepsLastCopy && historyOf(path, settings, list.privateRecords) === "main"
      : keepsLastCopy || (list.main.has(path) && !savedMain.has(path));
  };
}

/**
 * Looks at a file again after it was read. An ID record that changed since it was listed can now
 * name a private item, so it's noted instead of read again for the same history.
 */
function describeListed(
  nestRoot: string,
  listed: ReadonlyMap<string, FileFacts>,
  settings: VersionHistorySettings,
  changedRecords: Set<string>,
): (path: string) => Promise<FileFacts | null> {
  return async (path) => {
    const before = listed.get(path) ?? null;
    let now: FileFacts | null;
    try {
      now = fileFacts(await nodeSaveFileSystem.describe(join(nestRoot, ...path.split("/"))));
    } catch {
      // Its folder can't be entered anymore. What Git read of it stays.
      return before;
    }
    const canBecomePrivate =
      settings.deviceOnlyFolders.length > 0 && isInside(path, RECORDS_FOLDER);
    if (now === null || !canBecomePrivate || sameFileFacts(now, before)) return now;
    changedRecords.add(path);
    return before;
  };
}

import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { withSignal, type GitRunner } from "../git/git-runner.js";
import { readNestMetadata } from "../nests/nest-details.js";
import { createId } from "../utils/id.js";
import { gitIgnoreCheck, trackedIgnoredFiles } from "./git-ignore-check.js";
import { heldBackPaths } from "./held-back.js";
import { HISTORY_BRANCH, openHistory, withHistoryLock } from "./history-store.js";
import {
  listChangeRecords,
  listChangesSince,
  listRunningChanges,
  mergeChanges,
  type RunningChange,
} from "./running-changes.js";
import {
  buildSaveFileList,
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
import { nestHistoryPaths, type HistoryPaths, type NestHistoryPaths } from "./versioning-paths.js";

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
  onProgress?: ((hashedFiles: number) => void) | undefined;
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
    }
  /** Nothing was saved. `savePauseText` has the sentence for users. */
  | { status: "paused"; pause: SavePause }
  /** Nothing was saved, because a version could hold half of these changes. Try again later. */
  | { status: "change-running"; changes: RunningChange[] }
  /** Nothing was saved: `paths` was given, and a history has no version to take the rest from. */
  | { status: "whole-save-needed" };

/** How often a save starts over because a big change or an ID record got in between. */
const ATTEMPTS = 3;

type Attempt = SaveOutcome | { status: "start-over" };

/**
 * Saves a Nest as a version in its main history and, for device-only files, one in its device-only
 * history. A history whose files didn't change gets a version only for a name or a note.
 *
 * It doesn't look at the setting `mode`: the caller decides whether the Nest is saved at all.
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
    const opened = await openHistory(git, gitDir, context.now());
    if (opened.setAside !== null) setAside.push(opened.setAside);
  };
  return withHistoryLock(paths.lock, { signal: input.signal }, async () => {
    for (let attempt = 1; ; attempt += 1) {
      input.signal?.throwIfAborted();
      const result = await trySave({ ...context, git }, input, paths, open, attempt === ATTEMPTS);
      if (result.status !== "start-over") return { ...result, setAside };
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
  const { git } = context;
  const { settings, warnings: settingWarnings } = await readNest(nestRoot);
  const settingsPause = pauseForSettings(settingWarnings);
  if (settingsPause) return { status: "paused", pause: settingsPause };

  const storagePath = join(histories.main.gitDir, "..");
  const overdue = input.overdueChanges ?? new Set<string>();
  // The records first: a change that ends in between counts as new below.
  const recordsBefore = await listChangeRecords(nestRoot);
  const running = await listRunningChanges(nestRoot);
  if (running.some(({ id }) => !overdue.has(id))) {
    return { status: "change-running", changes: running };
  }

  await open(histories.main);
  const hasDeviceOnly = (await nodeFileSystem.stat(histories.deviceOnly.gitDir)) !== null;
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

  const texts = {
    main: textFor("main", input, settings),
    deviceOnly: textFor("device-only", input, settings),
  };
  // A history left without a version would ask for a whole save every time. Give it an empty one.
  if (savedDeviceOnly === null) texts.deviceOnly.hasOwnText = true;
  const savesDeviceOnly = hasDeviceOnly || list.deviceOnly.size > 0 || texts.deviceOnly.hasOwnText;
  if (savesDeviceOnly && !hasDeviceOnly) await open(histories.deviceOnly);

  const changedRecords = new Set<string>();
  const prepare = (history: HistoryPaths, kind: HistoryKind, wanted: Map<string, FileFacts>) =>
    prepareSnapshot({
      git,
      history,
      workTree: nestRoot,
      wanted,
      keep: keepRule(kind, list, settings, paths),
      describe: describeListed(nestRoot, wanted, settings, changedRecords),
      now: context.now(),
      signal,
      onProgress: input.onProgress,
    });
  const prepared: PreparedSnapshot[] = [];
  try {
    const main = await prepare(histories.main, "main", list.main);
    prepared.push(main);
    const deviceOnly = savesDeviceOnly
      ? await prepare(histories.deviceOnly, "device-only", list.deviceOnly)
      : null;
    if (deviceOnly) prepared.push(deviceOnly);

    // Nothing is in a version yet, so a change that got in between can still be kept out.
    const seen = await listChangesSince(nestRoot, recordsBefore);
    const inBetween = seen.filter(({ id }) => !overdue.has(id));
    if (inBetween.length > 0 || changedRecords.size > 0) {
      if (!isLast) return { status: "start-over" };
      if (inBetween.some((change) => change.paths === null)) {
        return { status: "change-running", changes: inBetween };
      }
    }
    // What ran at the start may name fewer paths once it's done.
    const heldBack = mergeChanges([...running, ...seen]).filter((change) => change.paths !== null);
    if (heldBack.length > 0 || changedRecords.size > 0) {
      const isHeldBack = await heldBackPaths(nestRoot, heldBack, list);
      for (const snapshot of prepared) {
        await snapshot.putBack((path) => changedRecords.has(path) || isHeldBack(path));
      }
    }

    const written = await writeVersions(context, {
      list,
      settings,
      texts,
      signal,
      main,
      deviceOnly,
    });
    const warnings = [...list.warnings, ...prepared.flatMap((snapshot) => snapshot.warnings)];
    return {
      status: "done",
      ...written,
      heldBack,
      warnings: warnings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      skipped: list.skipped,
      repositories: list.repositories,
    };
  } finally {
    for (const snapshot of prepared) await snapshot.discard();
  }
}

/** Builds both messages first, because a save that's being written is no longer cancelled. */
async function writeVersions(
  { device }: VersioningContext,
  save: {
    list: SaveFileList;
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
  const main = await write(save.main, mainMessage, texts.main.hasOwnText);
  if (!save.deviceOnly || deviceOnlyMessage === null) {
    return { main, deviceOnly: { status: "absent" } };
  }
  const deviceOnly = await write(save.deviceOnly, deviceOnlyMessage, texts.deviceOnly.hasOwnText);
  return { main, deviceOnly };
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
 * Which files of the last version stay as they are. A kept file stays only in the history it
 * belongs to now, so a folder that became device-only leaves the main history.
 */
function keepRule(
  kind: HistoryKind,
  list: SaveFileList,
  settings: VersionHistorySettings,
  paths: readonly string[] | undefined,
): (path: string) => boolean {
  const named = paths && new Set(paths);
  return (path) => {
    const isOutside = named !== undefined && !isInsideAny(path, named);
    // The list only read the ID records it was asked for, so it can't tell which others are private.
    if (isOutside && isInside(path, RECORDS_FOLDER)) return true;
    return (
      (isOutside || isKept(list, path)) && historyOf(path, settings, list.privateRecords) === kind
    );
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

import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import {
  listUnfinishedTransfers,
  readNestMetadata,
  type CatalogRefreshResult,
  type RegisteredNest,
} from "@nido/core";
import {
  excludedPages,
  type FreeBytes,
  nestHistoryPaths,
  parseVersionHistorySettings,
  readHistoryStatus,
  type VersionHistorySettings,
  versioningRoot,
} from "@nido/core/versioning";
import {
  activityLogEnd,
  addChange,
  CHANGE_LIMIT_MS,
  changedPaths,
  type HistoryState,
  isDailySaveDue,
  joinChanges,
  LIMITED_SAVE_MAX_PATHS,
  listRunningChanges,
  nextSave,
  readHistoryState,
  RECORD_PATHS,
  removeGitLocks,
  type repairLookups,
  retryDelayMs,
  saveNestHistory,
  type SaveNestResult,
  saveRulesMark,
  type tidyHistories,
  type UnsavedChanges,
  type VersioningContext,
  withHistoryLock,
  writeHistoryState,
  writeHistoryStatus,
} from "@nido/core/versioning-write";
import { createHistoryHome, fileStamp, historyFailureCode } from "./history-home.js";
import { createHistoryHousekeeper } from "./history-housekeeper.js";
import {
  isOn,
  type NestHistory,
  newNestHistory,
  nextSaveAt,
  refuseRequests,
  SET_ASIDE,
  type SaveRequest,
  type SaveRequestResult,
  statusOf,
  type WaitingRequest,
} from "./history-nest.js";

/** How often it looks at settings, due saves and running changes. */
export const HISTORY_CHECK_MS = 5000;

/** How often it looks whether a change ended whose files are still to be saved. */
const HELD_CHECK_MS = 60_000;

/**
 * How long whole saves wait when limited ones still ask for them after one. That's not expected to
 * go on, except while a stuck change holds back lines of the log. The first one doesn't wait.
 */
const WHOLE_AGAIN_MS = 30 * 60_000;

/** After this many failed refreshes, a save looks at the whole Nest, which needs no log. */
const MAX_REFRESH_FAILURES = 3;

/** More files than this can't be saved in the time a stop has. */
const LAST_SAVE_MAX_PATHS = 100;

/** How long a stop waits for a canceled save. One that's writing a version still finishes. */
const CANCEL_WAIT_MS = 2000;

export type HistorySaverOptions = {
  homePath: string;
  stateFolder: string;
  now: () => Date;
  /** Milliseconds on a clock that only goes forward, so a changed system time delays nothing. */
  clock?: () => number;
  /** Refreshes the Nest's catalog if a change still waits for it. */
  catchUp: (nest: RegisteredNest) => Promise<void>;
  /** Saves a Nest: Core's `saveNestHistory`. Tests wrap it. */
  save?: typeof saveNestHistory;
  /** Packs a Nest's histories: Core's `tidyHistories`. Tests wrap it. */
  tidy?: typeof tidyHistories;
  /** Repairs a Nest's lookup files: Core's `repairLookups`. Tests wrap it. */
  repair?: typeof repairLookups;
  /** The free space on the disk. Tests replace it. */
  freeBytes?: FreeBytes;
};

export type HistorySaver = {
  /** The Nests in the Home. One that's gone is forgotten, but a save that runs still finishes. */
  setNests(nests: readonly RegisteredNest[]): void;
  /** Something changed in the Nest. */
  noteChange(nestId: string): void;
  /** The Nest's catalog was refreshed, so the activity log is complete. */
  noteRefresh(nestId: string, result: CatalogRefreshResult): void;
  /** Starts what's due. Call it every `HISTORY_CHECK_MS`, once the first refreshes are done. */
  check(): Promise<void>;
  /** Saves a Nest before anything else. It can interrupt a whole save of the Nest once. */
  saveNow(nestId: string, request?: SaveRequest): Promise<SaveRequestResult>;
  /** Resolves once nothing is being checked or saved. */
  idle(): Promise<void>;
  /** Starts no more saves and cancels whole ones. The next start makes them again. */
  beginStop(): void;
  /** Saves the last changes until `deadline`. Without one, it cancels everything. */
  stop(deadline: AbortSignal | null): Promise<void>;
};

/** One whole save and one limited save can run at a time, but never both in one Nest. */
type Job = { kind: "whole" | "limited"; nest: NestHistory; cancel: AbortController };

/**
 * Saves the Nests of a Home that have version history on, a while after they change. It never
 * throws and never waits on a Nest's refresh queue with a save, so cataloging goes on meanwhile.
 */
export function createHistorySaver(options: HistorySaverOptions): HistorySaver {
  const { homePath, stateFolder, now, catchUp } = options;
  const clock = options.clock ?? (() => performance.now());
  const save = options.save ?? saveNestHistory;
  const home = createHistoryHome({
    homePath,
    stateFolder,
    now,
    clock,
    freeBytes: options.freeBytes,
  });
  const versioningFolder = versioningRoot(homePath);
  const nests = new Map<string, NestHistory>();
  const jobs = new Map<Job, Promise<void>>();
  /** Set while this monitor may write. A null context means that the histories didn't open. */
  let ours: { context: VersioningContext | null } | null = null;
  let checking: Promise<void> | null = null;
  let isStopping = false;

  const followSettings = async (nest: NestHistory) => {
    const stamp = await fileStamp(join(nest.nest.rootPath, ".nido", "nest.json"));
    if (stamp === nest.settingsStamp) return;
    const metadata = await readNestMetadata(nest.nest.rootPath);
    nest.settingsStamp = stamp;
    nest.settingsUnreadable = metadata?.id !== nest.nest.id;
    if (metadata === null || nest.settingsUnreadable) return;
    const before = nest.settings;
    const { settings } = parseVersionHistorySettings(metadata.versionHistory);
    nest.settings = settings;
    if (!isOn(nest)) return turnOff(nest);
    if (!before?.enabled) nest.turnedOnAt = now().toISOString();
    if (before && saveRulesMark(before) !== saveRulesMark(settings)) {
      nest.unsaved = addChange(nest.unsaved, clock());
    }
    // It may have fixed what stopped the last save.
    if (nest.pause !== null) nest.notBefore = clock();
  };

  /** Goes on from what the last monitor stored, with a whole save for what it missed. */
  const load = async (nest: NestHistory) => {
    if (nest.isLoaded) return;
    const { id } = nest.nest;
    nest.state = await readHistoryState(homePath, id);
    const last = await readHistoryStatus(homePath, id);
    nest.lastSavedAt = last?.lastSavedAt ?? null;
    nest.sizeBytes = last?.sizeBytes ?? null;
    nest.excludedPages = last?.excludedPages ?? 0;
    nest.repositories = last?.repositories ?? 0;
    nest.size = null;
    // Told until the user removes it.
    nest.setAside = (last?.notices ?? []).flatMap(({ code, place }) =>
      code === SET_ASIDE && place !== undefined && existsSync(join(versioningFolder, place))
        ? [place]
        : [],
    );
    nest.whole = { reason: "startup", required: !nest.state?.log };
    nest.isLookupBehind = true;
    nest.isLoaded = true;
    nest.isReadWhileOff = false;
  };

  const turnOff = (nest: NestHistory) => {
    nest.isLoaded = false;
    nest.unsaved = null;
    nest.whole = null;
    nest.pause = null;
    refuseRequests(nest, "off");
  };

  /** Stores when version history was turned on or off, for a Nest that has versions. */
  const noteTurn = async (nest: NestHistory) => {
    if (nest.settings === null || nest.isBusy) return;
    const to = isOn(nest) ? "on" : "off";
    if (to === "off" && !nest.isReadWhileOff) {
      nest.state = await readHistoryState(homePath, nest.nest.id);
      nest.isReadWhileOff = true;
    }
    if (!nest.state || (nest.state.turns.at(-1)?.to ?? "on") === to) return;
    const turns = [...nest.state.turns, { to, at: now().toISOString() } as const];
    await keepState(nest, { ...nest.state, turns });
  };

  const runCheck = async () => {
    for (const nest of nests.values()) await followSettings(nest).catch(() => undefined);
    const on = [...nests.values()].filter(isOn);
    // Without such a Nest, nothing is created in the Home. Older versions still follow the setting
    // that says who can read them.
    if ((on.length === 0 && !existsSync(versioningFolder)) || isStopping) return;
    const state = await home.check();
    if (state.status === "not-ours") {
      ours = null;
      // The other monitor may save meanwhile.
      for (const nest of nests.values()) nest.isLoaded = nest.isReadWhileOff = false;
      return;
    }
    for (const nest of on) await load(nest);
    const didOpen = state.status === "ready";
    if (didOpen && ours?.context === null) for (const nest of on) nest.pause = null;
    ours = { context: didOpen ? state.context : null };
    if (state.status === "failed") for (const nest of on) nest.pause = state.code;
    if (didOpen) {
      for (const nest of nests.values()) await noteTurn(nest).catch(() => undefined);
      for (const nest of on) {
        await checkHeldChanges(nest);
        checkUnreadFiles(nest);
        const { lastWholeAt, whole } = nest;
        if (!whole && lastWholeAt !== null) {
          if (isDailySaveDue(clock(), lastWholeAt, nextSaveAt(nest))) {
            nest.whole = { reason: "daily", required: false };
          }
        }
      }
      startDueSaves();
      if (!isStopping) await housekeeper.check(state.context, on);
    }
    for (const nest of on) publish(nest);
    await Promise.all(on.map(({ publishing }) => publishing));
  };

  const runningChanges = ({ nest: { id, rootPath } }: NestHistory) =>
    listRunningChanges(rootPath, { homePath, nestId: id });

  /** The files of a change that was in the way are saved after it ends. */
  const checkHeldChanges = async (nest: NestHistory) => {
    if (nest.held.size === 0 || nest.isBusy || clock() < nest.heldCheckAt) return;
    nest.heldCheckAt = clock() + HELD_CHECK_MS;
    const running = await runningChanges(nest).catch(() => null);
    if (running === null || running.some(({ id }) => nest.held.has(id))) return;
    nest.held = new Set();
    nest.stuck = null;
    nest.unsaved = addChange(nest.unsaved, clock());
  };

  /** Nothing says when a file can be read again, so it's tried now and then. */
  const checkUnreadFiles = (nest: NestHistory) => {
    if (!nest.state?.unread.length || nest.isBusy || clock() < nest.unreadCheckAt) return;
    nest.unreadCheckAt = Infinity;
    nest.unsaved ??= addChange(null, clock());
  };

  const startDueSaves = () => {
    if (isStopping || !ours?.context) return;
    const { context } = ours;
    const at = clock();
    const isFree = (kind: Job["kind"]) => ![...jobs.keys()].some((job) => job.kind === kind);
    const ready = () =>
      [...nests.values()].filter((nest) => isOn(nest) && !nest.isBusy && nest.notBefore <= at);
    if (isFree("limited")) {
      const dueAt = (nest: NestHistory) => {
        if (nest.requests.length > 0) return -Infinity;
        return nest.unsaved && nest.settings ? nextSave(nest.unsaved, nest.settings).at : Infinity;
      };
      const [next] = ready()
        .filter((nest) => !nest.whole?.required && dueAt(nest) <= at)
        .sort((a, b) => dueAt(a) - dueAt(b));
      if (next) start(context, next, "limited");
    }
    if (isFree("whole")) {
      const next = ready().find(
        ({ whole, requests }) => whole && (whole.required || requests.length === 0),
      );
      if (next) start(context, next, "whole");
    }
  };

  const start = (
    context: VersioningContext,
    nest: NestHistory,
    kind: Job["kind"],
    last?: AbortSignal,
  ): Promise<void> => {
    const job: Job = { kind, nest, cancel: new AbortController() };
    // From here on, a change belongs to the next save.
    const taken = nest.unsaved;
    nest.unsaved = null;
    nest.isBusy = true;
    const request = nest.requests.shift();
    const signal = last ? AbortSignal.any([last, job.cancel.signal]) : job.cancel.signal;
    const done = attempt(context, job, taken, request, signal, last !== undefined)
      .catch((error: unknown) => {
        if (signal.aborted) return null;
        return fail(nest, historyFailureCode(error));
      })
      .then((result) => {
        // An interrupted or postponed save starts again, with the same lines of the log.
        if (result?.outcome !== "saved" && result?.outcome !== "unchanged") {
          nest.unsaved = joinChanges(taken, nest.unsaved);
        }
        // A failed request can be about changes that nothing else knows of, so it's tried again too.
        if (result?.outcome === "failed" && !nest.whole) nest.unsaved ??= addChange(null, clock());
        if (request && result) request.resolve(result);
        else if (request) nest.requests.unshift(request);
        nest.isBusy = false;
        nest.isSaving = false;
        nest.firstVersion = null;
        jobs.delete(job);
        if (!isOn(nest)) turnOff(nest);
        else if (isStopping) refuseRequests(nest, "stopping");
        else if (nests.get(nest.nest.id) !== nest) refuseRequests(nest, "off");
        startDueSaves();
        // Also when it was turned off or left the Home meanwhile, or it would say `saving` forever.
        publish(nest, true);
      });
    jobs.set(job, done);
    return done;
  };

  const fail = (nest: NestHistory, code: string): SaveRequestResult => {
    nest.failures += 1;
    nest.notBefore = clock() + retryDelayMs(nest.failures);
    nest.pause = code;
    return { outcome: "failed", code };
  };

  /** Gives null when the save has to wait or needs the whole Nest. It's then still to be made. */
  const attempt = async (
    context: VersioningContext,
    { kind, nest }: Job,
    taken: UnsavedChanges | null,
    request: WaitingRequest | undefined,
    signal: AbortSignal,
    isLast: boolean,
  ): Promise<SaveRequestResult | null> => {
    const { settings } = nest;
    const { id, rootPath } = nest.nest;
    // Packing may not run in the same Nest, or next to a whole save of any Nest.
    await housekeeper.release(kind === "whole" ? undefined : nest);
    if (settings === null) return null;
    const reason = request
      ? "manual"
      : isLast
        ? "shutdown"
        : ((kind === "whole" ? nest.whole?.reason : undefined) ??
          (taken ? nextSave(taken, settings).reason : "delay"));
    const requireWhole = (canRepeat: boolean) => {
      if (canRepeat && nest.needsWholeAgain && !request && nest.lastWholeAt !== null) {
        nest.notBefore = nest.lastWholeAt + WHOLE_AGAIN_MS;
      }
      if (canRepeat) nest.needsWholeAgain = true;
      nest.whole = { reason: nest.whole?.reason ?? reason, required: true };
      return null;
    };
    nest.isCatchingUp = true;
    const isCaughtUp = await catchUp(nest.nest).then(
      () => true,
      () => false,
    );
    nest.isCatchingUp = false;
    signal.throwIfAborted();
    nest.refreshFailures = isCaughtUp ? 0 : nest.refreshFailures + 1;
    if (!isCaughtUp && kind === "limited") {
      // The log misses what the refresh would have found.
      if (isLast) return null;
      if (request || nest.refreshFailures >= MAX_REFRESH_FAILURES) return requireWhole(true);
      nest.notBefore = clock() + retryDelayMs(nest.refreshFailures);
      return null;
    }

    const overdue = await overdueChanges(nest);
    if (overdue === null) return null;
    await removeLeftoverLocks(nest, signal);

    const { main } = nestHistoryPaths(homePath, id);
    let paths: string[] | undefined;
    let place = kind === "whole" ? await activityLogEnd(rootPath) : null;
    if (kind === "limited") {
      const changed = await changedPaths({
        git: context.git,
        gitDir: main.gitDir,
        nestRoot: rootPath,
        settings,
        state: nest.state,
      });
      if (changed.kind === "whole") {
        // While a stuck change holds back lines of the log, they're read again each time.
        return requireWhole(nest.held.size > 0);
      }
      place = changed.place;
      const unread = nest.state?.unread ?? [];
      const all = [...new Set([...changed.paths, ...unread])];
      if (isLast && all.length > LAST_SAVE_MAX_PATHS) return null;
      if (all.length === 0 && !request && !nest.hasOldRecords) {
        if (nest.state) await keepState(nest, { ...nest.state, log: place });
        clearFailure(nest);
        return { outcome: "unchanged" };
      }
      paths = [...all, ...RECORD_PATHS];
    }

    nest.isSaving = true;
    publish(nest);
    const isFirst = nest.state === null && nest.lastSavedAt === null;
    const result = await save(context, {
      nestRoot: rootPath,
      reason,
      client: request?.client,
      note: request?.note,
      paths,
      overdueChanges: overdue,
      signal,
      // The next check publishes it, so the file isn't written after every batch.
      onProgress: isFirst
        ? (progress) => {
            nest.firstVersion = progress;
          }
        : undefined,
      // The history's lock is held, so this only starts writing the status.
      onSetAside: (path) => {
        try {
          const place = relative(versioningFolder, path).replaceAll("\\", "/");
          nest.setAside = [...nest.setAside, place];
          publish(nest, true);
        } catch {
          // The next check publishes it.
        }
      },
    });
    if (result.status === "whole-save-needed") {
      return requireWhole(true);
    }
    if (result.status === "change-running") {
      waitForChanges(nest);
      return null;
    }
    if (result.status === "paused") return fail(nest, result.pause.code);
    return finish(nest, kind, settings, place, overdue, result);
  };

  const finish = async (
    nest: NestHistory,
    kind: Job["kind"],
    settings: VersionHistorySettings,
    place: HistoryState["log"],
    overdue: ReadonlySet<string>,
    result: Extract<SaveNestResult, { status: "done" }>,
  ): Promise<SaveRequestResult> => {
    // A change that was in the way has files to save later, so its lines are read again then.
    const log = result.heldBack.length === 0 ? place : (nest.state?.log ?? null);
    nest.held = new Set([...overdue, ...result.heldBack.map(({ id }) => id)]);
    nest.heldCheckAt = clock();
    nest.hasOldRecords = result.warnings.some(
      ({ path, reason }) => reason === "changing" && path.startsWith(".nido/"),
    );
    if (nest.hasOldRecords) nest.unsaved = addChange(nest.unsaved, clock());
    const unreadNow = result.warnings.flatMap(({ path, reason }) =>
      reason === "unreadable" && path !== "." ? [path] : [],
    );
    // A change that was in the way can hide that a file from before still isn't saved.
    const unreadBefore = result.heldBack.length > 0 ? (nest.state?.unread ?? []) : [];
    const unread = [...new Set([...unreadNow, ...unreadBefore])].slice(0, LIMITED_SAVE_MAX_PATHS);
    nest.unreadTries = unread.length > 0 ? nest.unreadTries + 1 : 0;
    nest.unreadCheckAt = clock() + retryDelayMs(nest.unreadTries);
    if (kind === "whole") {
      await keepState(nest, {
        log,
        rules: saveRulesMark(settings),
        lastWholeSaveAt: now().toISOString(),
        repositories: result.repositories.map(({ path }) => path),
        unread,
        packedAt: nest.state?.packedAt ?? now().toISOString(),
        cleanedAt: nest.state?.cleanedAt ?? now().toISOString(),
        turns: nest.state?.turns ?? [{ to: "on", at: nest.turnedOnAt ?? now().toISOString() }],
      });
      nest.excludedPages = excludedPages(result.skipped).length;
      nest.repositories = result.repositories.filter(({ choice }) => choice === "own-git").length;
      nest.whole = null;
      nest.wasInterrupted = false;
      nest.lastWholeAt = clock();
    } else if (nest.state) {
      nest.needsWholeAgain = false;
      await keepState(nest, { ...nest.state, log, unread });
    }
    clearFailure(nest);
    nest.lastSavedAt = now().toISOString();
    const isNew = result.main.status === "saved" || result.deviceOnly.status === "saved";
    // Counted again at the next check, so no save waits for it.
    if (isNew) nest.size = null;
    if (result.isLookupBehind) nest.isLookupBehind = true;
    return { outcome: isNew ? "saved" : "unchanged" };
  };

  const clearFailure = (nest: NestHistory) => {
    nest.failures = 0;
    nest.notBefore = -Infinity;
    nest.pause = null;
  };

  const keepState = async (nest: NestHistory, state: HistoryState) => {
    await writeHistoryState(homePath, nest.nest.id, state);
    nest.state = state;
  };

  const waitForChanges = (nest: NestHistory) => {
    nest.isBlocked = true;
    nest.notBefore = clock() + HISTORY_CHECK_MS;
  };

  /** Null while a big change runs that hasn't held back saves for too long. */
  const overdueChanges = async (nest: NestHistory): Promise<Set<string> | null> => {
    const running = await runningChanges(nest);
    const at = clock();
    nest.runningSince = new Map(
      running.map(({ id }) => [id, nest.runningSince.get(id) ?? at] as const),
    );
    const overdue = [...nest.runningSince].filter(([, since]) => at - since >= CHANGE_LIMIT_MS);
    if (overdue.length < running.length) {
      waitForChanges(nest);
      return null;
    }
    nest.isBlocked = false;
    const ids = new Set(overdue.map(([id]) => id));
    nest.stuck = null;
    if (ids.size > 0) {
      const { transfers } = await listUnfinishedTransfers(nest.nest.rootPath);
      const isMove = transfers.some(({ id, operation }) => ids.has(id) && operation === "move");
      nest.stuck = isMove ? "move-stuck" : "change-stuck";
    }
    return ids;
  };

  /** No Git command of an earlier monitor can still be writing, because this one holds the locks. */
  const removeLeftoverLocks = async (nest: NestHistory, signal: AbortSignal) => {
    if (nest.hasCleanLocks) return;
    const { lock, main, deviceOnly } = nestHistoryPaths(homePath, nest.nest.id);
    await withHistoryLock(lock, { signal }, async () => {
      await removeGitLocks(main.gitDir);
      await removeGitLocks(deviceOnly.gitDir);
    });
    nest.hasCleanLocks = true;
  };

  /**
   * Writes the Nest's status when something in it changed. `always` also writes it for a Nest that
   * was turned off or left the Home while its save ran.
   */
  const publish = (nest: NestHistory, always = false) => {
    const isFollowed = nests.get(nest.nest.id) === nest && isOn(nest);
    if (!ours || !(isFollowed || always)) return;
    const status = statusOf(nest, isStopping);
    const key = JSON.stringify(status);
    if (key === nest.publishedAs) return;
    nest.publishedAs = key;
    const at = now();
    const timeOf = (time: number | null) =>
      time === null ? null : new Date(at.getTime() + time - clock()).toISOString();
    const { unsavedSince, nextSaveAt, ...rest } = status;
    const record = {
      ...rest,
      nestId: nest.nest.id,
      updatedAt: at.toISOString(),
      unsavedSince: timeOf(unsavedSince),
      nextSaveAt: timeOf(nextSaveAt),
    };
    nest.publishing = nest.publishing
      .then(() => writeHistoryStatus(homePath, record))
      .catch(() => {
        // Written again at the next check.
        nest.publishedAs = "";
      });
  };

  const housekeeper = createHistoryHousekeeper({
    now,
    clock,
    tidy: options.tidy,
    repair: options.repair,
    runningChanges,
    isWholeSaveRunning: () => [...jobs.keys()].some(({ kind }) => kind === "whole"),
    publish,
  });

  const cancelJobs = (shouldCancel: (job: Job) => boolean) => {
    for (const job of jobs.keys()) if (shouldCancel(job)) job.cancel.abort();
  };

  const idle = async () => {
    while (checking || jobs.size > 0) await Promise.all([checking, ...jobs.values()]);
    await housekeeper.idle();
    await Promise.all([...nests.values()].map(({ publishing }) => publishing));
  };

  return {
    setNests(registered) {
      const ids = new Set(registered.map(({ id }) => id));
      for (const [id, nest] of nests) {
        if (ids.has(id)) continue;
        nests.delete(id);
        refuseRequests(nest, "off");
      }
      for (const nest of registered) {
        const known = nests.get(nest.id);
        if (known) known.nest = nest;
        else nests.set(nest.id, newNestHistory(nest));
      }
    },
    noteChange(nestId) {
      const nest = nests.get(nestId);
      if (nest && isOn(nest)) nest.unsaved = addChange(nest.unsaved, clock());
    },
    noteRefresh(nestId, { events, initialized }) {
      const nest = nests.get(nestId);
      if (!nest || !isOn(nest)) return;
      // A new catalog starts without lines for what changed before it.
      if (initialized) nest.whole ??= { reason: "delay", required: true };
      // A signal can be missed. The refresh then finds the change.
      if (events.length > 0 && !nest.isCatchingUp) nest.unsaved ??= addChange(null, clock());
    },
    check() {
      if (isStopping) return Promise.resolve();
      checking ??= runCheck()
        .catch(() => undefined)
        .finally(() => {
          checking = null;
        });
      return checking;
    },
    saveNow(nestId, request = {}) {
      const nest = nests.get(nestId);
      if (isStopping) return Promise.resolve({ outcome: "failed", code: "stopping" });
      if (!nest || !isOn(nest) || !ours) {
        return Promise.resolve({ outcome: "failed", code: "off" });
      }
      return new Promise((resolve) => {
        nest.requests.push({ ...request, resolve });
        nest.failures = 0;
        nest.notBefore = -Infinity;
        housekeeper.cancel();
        // The first version is never interrupted: nothing can be saved before it.
        if (nest.state?.log && !nest.whole?.required && !nest.wasInterrupted) {
          cancelJobs((job) => {
            if (job.nest !== nest || job.kind !== "whole") return false;
            nest.wasInterrupted = true;
            return true;
          });
        }
        startDueSaves();
      });
    },
    idle,
    beginStop() {
      isStopping = true;
      housekeeper.cancel();
      cancelJobs(({ kind }) => kind === "whole");
      for (const nest of nests.values()) refuseRequests(nest, "stopping");
    },
    async stop(deadline) {
      isStopping = true;
      housekeeper.cancel();
      if (!deadline) cancelJobs(() => true);
      else deadline.addEventListener("abort", () => cancelJobs(() => true), { once: true });
      if (deadline?.aborted) cancelJobs(() => true);
      const finishing = (async () => {
        await idle();
        if (deadline && ours?.context) {
          for (const nest of nests.values()) {
            if (deadline.aborted) break;
            if (!isOn(nest) || !nest.unsaved || !nest.state?.log || nest.pause) continue;
            await start(ours.context, nest, "limited", deadline);
          }
        }
        await idle();
        await home.close();
      })().catch(() => undefined);
      // The lock is let go once everything ended, even if this stops waiting before that.
      await Promise.race([finishing, afterCancel(deadline)]);
    },
  };
}

/** Resolves a moment after `deadline`, or a moment from now without one. */
function afterCancel(deadline: AbortSignal | null): Promise<void> {
  return new Promise((resolve) => {
    const wait = () => void setTimeout(resolve, CANCEL_WAIT_MS).unref();
    if (!deadline || deadline.aborted) wait();
    else deadline.addEventListener("abort", wait, { once: true });
  });
}

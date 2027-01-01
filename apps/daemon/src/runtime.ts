import { existsSync, watch, type FSWatcher } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import {
  createChangeStamps,
  DAEMON_HEARTBEAT_MS,
  daemonStateFolder,
  fileErrorCode,
  loadRegisteredNests,
  noDaemonStateFolderMessage,
  deleteExpiredBlockMoveTexts,
  NestTurnError,
  purgeExpiredTrash,
  readSettings,
  refreshNestCatalog,
  watchDirectoryTree,
  withNestTurn,
  type DaemonHealth,
  type DaemonRole,
  type DirectoryWatchSet,
  type NidoCopy,
  type RegisteredNest,
  unfinishedChangesPath,
} from "@nido/core";
import type { saveNestHistory } from "@nido/core/versioning-write";
import {
  superviseChatsService,
  type ChatsServiceLaunch,
  type ChatsServiceSupervisor,
} from "./chats-service.js";
import { thisCopy } from "./copy.js";
import { acquireDaemonLock } from "./lock.js";
import {
  clearDaemonHealth,
  clearDaemonStopRequest,
  clearUnfinishedChanges,
  consumeDaemonStopRequest,
  removeStaleDaemonHealthTemps,
  writeDaemonHealth,
  writeUnfinishedChanges,
} from "./health.js";
import { createHistorySaver } from "./history-saver.js";
import { FINISH_CHANGES_MS } from "./stop.js";
import { keepWordIndexes, REPOSITORIES, type WordIndexLaunch } from "./word-index.js";

export type DaemonRuntimeOptions = {
  homePath: string;
  /** Where its status, lock and stop request go. Core's `daemonStateFolder` by default. */
  stateFolder?: string;
  debounceMs?: number;
  integrityIntervalMs?: number;
  /** How often it asks Core to delete expired trash items in each Nest, after its start (1 hour). */
  trashPurgeIntervalMs?: number;
  /** How often it rewrites its status while it runs (5s). */
  heartbeatMs?: number;
  /** Time to record pending changes across all Nests during shutdown (10s by default). */
  finishChangesMs?: number;
  now?: () => Date;
  onReady?: () => void;
  /** Sets up a Nest's watcher: Core's `watchDirectoryTree`. Tests wrap it. */
  watchDirectoryTree?: typeof watchDirectoryTree;
  /** Saves a Nest's version: Core's `saveNestHistory`. Tests wrap it. */
  saveNestHistory?: typeof saveNestHistory;
  /** Starts the Chats service while it monitors (`chatsServiceLaunch`). None by default. */
  chatsService?: ChatsServiceLaunch | null;
  /** Omit to disable word index updates. */
  wordIndex?: WordIndexLaunch;
};

/**
 * Why a monitor stopped monitoring: its stop request, SIGINT or SIGTERM, or what `yieldWhen` gave.
 */
export type MonitorEnd = "stop-requested" | "signal" | "paused" | "taken-over" | "record-gone";

export type MonitorOptions = DaemonRuntimeOptions & {
  stateFolder: string;
  /** Lets go of the lock this monitor took before it started. */
  releaseLock: () => Promise<void>;
  /** Written in its status. Missing for a monitor that can't pause (`DaemonHealth`'s `role`). */
  role?: DaemonRole;
  /** The copy it runs from: this one by default. */
  copy?: NidoCopy;
  /**
   * The monitor checks this every 100ms along with stop requests. If it gets a reason, it stops
   * and returns that reason. For `paused` and `taken-over`, the dev build's startup refresh
   * picks up pending changes. With `record-gone`, there may be no monitor to take over.
   */
  yieldWhen?: () => Promise<Exclude<MonitorEnd, "stop-requested" | "signal"> | null>;
  /**
   * Asked once it stops, with why: yes when another monitor takes over now and keeps the Chats
   * service running. Otherwise it stops the service.
   */
  handsOverChatsService?: (end: MonitorEnd) => Promise<boolean>;
};

/**
 * Runs the background monitor for one Home until it's asked to stop, and exits the process on
 * SIGINT or SIGTERM. The lock keeps out a second monitor for the same Home. `monitorHome` says
 * what it does while it runs.
 */
export async function runDaemon(options: DaemonRuntimeOptions): Promise<void> {
  const stateFolder = options.stateFolder ?? daemonStateFolder(options.homePath);
  if (!stateFolder) throw new Error(noDaemonStateFolderMessage());
  const copy = await thisCopy();
  const releaseLock = await acquireDaemonLock(stateFolder);
  const end = await monitorHome({ ...options, stateFolder, releaseLock, copy });
  if (end === "signal") process.exit(0);
}

/**
 * The caller must already hold the Home's lock. Watch every Nest in `home.json`, including later
 * additions. Refresh each catalog `debounceMs` (250ms) after its last signal. Refresh all at
 * startup and every `integrityIntervalMs` (5m) to catch missed signals. Write status at startup and
 * every `heartbeatMs` (5s) so readers can distinguish a busy monitor from an unresponsive one.
 *
 * With `chatsService`, keep the Chats service running from startup (`superviseChatsService`). On a
 * stop request, signal or `yieldWhen`, hand it to the next monitor if `handsOverChatsService`
 * allows it. Otherwise stop it.
 *
 * Once shutdown starts, the monitor opens no new watchers and stops writing "running". While Chats
 * stops, the monitor tries to record pending changes across all Nests within one deadline
 * (`finishChangesMs`, 10s by default). If changes remain at exit, the next monitor keeps
 * `unfinished-changes.json` until no Nest is pending. Versions of the last changes are saved within
 * the same deadline.
 *
 * A handover to a dev build skips this work and writes no marker. The next monitor refreshes
 * every Nest on startup. The monitor clears its status and releases the lock before returning.
 * A second SIGINT or SIGTERM skips the remaining wait but still clears the status and lock.
 */
export async function monitorHome(options: MonitorOptions): Promise<MonitorEnd> {
  const debounceMs = options.debounceMs ?? 250;
  const integrityIntervalMs = options.integrityIntervalMs ?? 5 * 60_000;
  const trashPurgeIntervalMs = options.trashPurgeIntervalMs ?? 60 * 60_000;
  const heartbeatMs = options.heartbeatMs ?? DAEMON_HEARTBEAT_MS;
  const now = options.now ?? (() => new Date());
  const watchNest = options.watchDirectoryTree ?? watchDirectoryTree;
  const { stateFolder, releaseLock } = options;
  const copy = options.copy ?? (await thisCopy());
  await clearDaemonStopRequest(stateFolder);
  // Best effort: a temp file it can't remove shouldn't stop the monitor.
  await removeStaleDaemonHealthTemps(stateFolder).catch(() => undefined);
  const startedAt = now().toISOString();
  /** An earlier stop left a marker that this monitor still needs to clear. */
  let leftOver = existsSync(unfinishedChangesPath(stateFolder));
  /** Finish removing the old marker before writing a new one at shutdown. */
  let markRemoved = Promise.resolve();
  const nestHealth = new Map<string, DaemonHealth["nests"][number]>();
  /**
   * The last watcher signal for each Nest with pending changes. A refresh clears the entry
   * only if it started after that signal.
   */
  const lastSignal = new Map<string, number>();
  const watchSets = new Map<string, DirectoryWatchSet>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const queues = new Map<string, Promise<void>>();
  /** Skip these Nests on the next run while they're waiting for a turn or deleting trash. */
  const purging = new Set<string>();
  /** Cancel all waits for a turn when the monitor stops. */
  const purgeWait = new AbortController();
  /** The Nests in `home.json` when the monitor last read it. Only these are refreshed. */
  let registered = new Set<string>();
  /** Counts reads of `home.json`, so only the newest one sets `registered`. */
  let registryReads = 0;
  let registryWatcher: FSWatcher | undefined;
  let registryTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let chats: ChatsServiceSupervisor | undefined;
  const wordIndexes = options.wordIndex && keepWordIndexes(options.wordIndex);
  let stopping = false;
  let healthWrites = Promise.resolve();

  // One write at a time, so `stop` clears the status only after earlier writes land. Once stopping,
  // a refresh that finishes late doesn't write the status back.
  const writeHealth = (state: DaemonHealth["state"] = "running"): Promise<void> => {
    const write = healthWrites.then(async () => {
      if (stopping && state === "running") return;
      await writeDaemonHealth(stateFolder, {
        schema: "nido.daemon-health.v1",
        pid: process.pid,
        state,
        startedAt,
        updatedAt: now().toISOString(),
        heartbeatMs,
        homePath: options.homePath,
        copy,
        ...(options.role ? { role: options.role } : {}),
        nests: [...nestHealth.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
      });
    });
    healthWrites = write.catch(() => undefined);
    return write;
  };

  /** Clears a Nest's pending mark once its changes are cataloged, and records how long they waited. */
  const settle = (entry: DaemonHealth["nests"][number], at: Date) => {
    if (entry.pendingSince === undefined) return;
    const lag = at.getTime() - Date.parse(entry.pendingSince);
    entry.lastLagMs = lag;
    entry.longestLagMs = Math.max(lag, entry.longestLagMs ?? 0);
    delete entry.pendingSince;
  };

  const refreshOne = async (nest: RegisteredNest, source: "startup" | "daemon" | "periodic") => {
    const started = now().getTime();
    const result = await refreshNestCatalog(nest.rootPath, { source, now });
    // Unregistered while this refresh ran: its status and watcher are already gone.
    if (!registered.has(nest.id)) return;
    history.noteRefresh(nest.id, result);
    const written = now();
    const previous = nestHealth.get(nest.id);
    const entry: DaemonHealth["nests"][number] = {
      ...previous,
      id: nest.id,
      slug: nest.slug,
      lastReconcileAt: written.toISOString(),
      events: result.events.length,
      findings: result.findings.length,
    };
    // A signal during the refresh may mean we missed a change. Keep unwatched Nests pending
    // too, except during shutdown, when we close all watchers before the final refresh.
    const covered = (lastSignal.get(nest.id) ?? 0) < started;
    if (covered) lastSignal.delete(nest.id);
    if (covered && (stopping || watchSets.has(nest.id))) settle(entry, written);
    nestHealth.set(nest.id, entry);
    wordIndexes?.changed(nest.id);
    // The catalog is already saved, so a watcher failure doesn't invalidate this refresh.
    // The next refresh tries again.
    await watchSets
      .get(nest.id)
      ?.refresh()
      .catch(() => undefined);
  };

  /**
   * Runs `work` on the Nest's queue, after what's already queued for it, so two jobs never run
   * on one Nest at once. Work still waiting its turn when the monitor stops, or when its Nest is
   * unregistered, doesn't start.
   */
  const enqueue = async (nest: RegisteredNest, work: () => Promise<unknown>): Promise<void> => {
    const previous = queues.get(nest.id) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        if (!stopping && registered.has(nest.id)) await work();
      });
    queues.set(nest.id, next);
    try {
      await next;
    } finally {
      if (queues.get(nest.id) === next) queues.delete(nest.id);
    }
  };

  const queueRefresh = (nest: RegisteredNest, source: "startup" | "daemon" | "periodic") =>
    enqueue(nest, () => refreshOne(nest, source));

  /** Saves each Nest's versions. It never runs on a Nest's queue, so refreshes don't wait for it. */
  const history = createHistorySaver({
    homePath: options.homePath,
    stateFolder,
    now,
    save: options.saveNestHistory,
    catchUp: async (nest) => {
      if (stopping || !isPending(nest.id)) return;
      clearTimeout(timers.get(nest.id));
      timers.delete(nest.id);
      await queueRefresh(nest, "daemon");
    },
  });
  /** False until the first refresh of every Nest, which goes before any save. */
  let savesHistory = false;

  /**
   * Asks Core to delete expired entries in each registered Nest's trash. The monitor reads
   * the time in trash again when each entry gets its turn. It silently retries failed
   * deletions on the next run.
   *
   * Wait for a turn outside the Nest's queue so a long move can't delay catalog refreshes.
   */
  const purgeTrash = async () => {
    if (stopping) return;
    const retention = await readRetention();
    const nests = await loadRegisteredNests(options.homePath);
    await Promise.all(
      nests.map(async (nest) => {
        if (stopping || purging.has(nest.id)) return;
        purging.add(nest.id);
        const inTurn = purgeTurn(nest.rootPath);
        await purgeExpiredTrash(nest.rootPath, {
          retention,
          // Keep the entry if the Nest left the Home or shutdown began during the wait.
          retentionNow: async () =>
            stopping || !registered.has(nest.id) ? "never" : readRetention(),
          now,
          inTurn,
        }).catch(() => undefined);
        purging.delete(nest.id);
      }),
    );
  };

  /** If the monitor can't read the time in trash, return "never" to prevent deletion. */
  const readRetention = async () => {
    const settings = await readSettings(options.homePath);
    const isUnreadable =
      settings.status === "invalid" ||
      settings.issues.some((issue) => issue.key === "trash.retention");
    return isUnreadable ? "never" : settings.values["trash.retention"];
  };

  /**
   * Delete each entry in an exclusive turn. If Core can't write the turn file, proceed
   * without a turn. Never retry a deletion that already started.
   */
  const purgeTurn =
    (nestRoot: string) =>
    async <T>(task: () => Promise<T>): Promise<T> => {
      let started = false;
      const run = () => {
        started = true;
        return task();
      };
      const { signal } = purgeWait;
      try {
        return await withNestTurn(
          nestRoot,
          { kind: "alone", paths: [] },
          { what: "change", signal },
          run,
        );
      } catch (error) {
        if (started || signal.aborted || !(error instanceof NestTurnError)) throw error;
        return run();
      }
    };

  /** Deletes the text kept to undo moves of blocks once it's too old, whatever the time in trash. */
  const purgeUndoTexts = async () => {
    if (stopping) return;
    const nests = await loadRegisteredNests(options.homePath);
    await Promise.all(
      nests.map((nest) =>
        enqueue(nest, () => deleteExpiredBlockMoveTexts(nest.rootPath, now())).catch(
          () => undefined,
        ),
      ),
    );
  };

  const purge = () => {
    void purgeTrash().catch(() => undefined);
    void purgeUndoTexts().catch(() => undefined);
  };

  const schedule = (nest: RegisteredNest) => {
    const signalled = now();
    lastSignal.set(nest.id, signalled.getTime());
    history.noteChange(nest.id);
    // The first signal marks the Nest pending; a burst keeps the first time.
    const entry = nestHealth.get(nest.id);
    if (entry && entry.pendingSince === undefined) entry.pendingSince = signalled.toISOString();
    // Shutdown handles pending changes without a debounce timer.
    if (stopping) return;
    const existing = timers.get(nest.id);
    if (existing) clearTimeout(existing);
    timers.set(
      nest.id,
      setTimeout(() => {
        timers.delete(nest.id);
        void queueRefresh(nest, "daemon")
          .then(() => {
            if (!stopping) removeOldMark();
            return writeHealth();
          })
          .catch(() => writeHealth());
      }, debounceMs),
    );
  };

  /**
   * Drops what the monitor keeps for a Nest that left `home.json`: its status, with its pending
   * and lag marks, and its timer.
   */
  const forget = (id: string) => {
    nestHealth.delete(id);
    lastSignal.delete(id);
    // A change seen just before the Nest left would otherwise still refresh it.
    clearTimeout(timers.get(id));
    timers.delete(id);
  };

  /** Keep a Nest from appearing up to date after a failed refresh. */
  const markPending = (id: string) => {
    const entry = nestHealth.get(id);
    if (entry) entry.pendingSince ??= now().toISOString();
  };

  const isPending = (id: string) => nestHealth.get(id)?.pendingSince !== undefined;

  const anyPending = () => [...nestHealth.keys()].some(isPending);

  /**
   * Keep the previous stop's marker until every Nest catches up. A failed startup refresh
   * leaves the Nest pending even if the watcher sends no new signal.
   */
  const removeOldMark = () => {
    if (!leftOver || anyPending()) return;
    leftOver = false;
    markRemoved = clearUnfinishedChanges(stateFolder).catch(() => undefined);
  };

  /** Start watching the Nest unless it already has a watcher. */
  const watchOnce = async (nest: RegisteredNest) => {
    const watching = watchSets.get(nest.id);
    if (watching) {
      // The Nest's folder may have been missing or unreadable at the last check. Look for
      // folders to watch again before the refresh reads them.
      if (isPending(nest.id)) await watching.refresh();
      return;
    }
    const watchSet = await watchNest(nest.rootPath, () => schedule(nest));
    // Stopped meanwhile: `stop` already closed the watchers, and a new one would keep it running.
    if (stopping) {
      watchSet.close();
      return;
    }
    // A newer read of `home.json` may have dropped this Nest during the walk. It had no watcher
    // yet, so that read's cleanup didn't see it.
    if (!registered.has(nest.id)) {
      watchSet.close();
      forget(nest.id);
      return;
    }
    // A read running alongside watched it first.
    if (watchSets.has(nest.id)) watchSet.close();
    else watchSets.set(nest.id, watchSet);
  };

  const refreshRegistry = async (source: "startup" | "periodic") => {
    const read = ++registryReads;
    const nests = await loadRegisteredNests(options.homePath);
    // A newer read started while this one loaded: its list is the newer one, and it does the work.
    if (read !== registryReads) return;
    registered = new Set(nests.map((nest) => nest.id));
    history.setNests(nests);
    // A Nest it hasn't cataloged yet is pending until its first refresh is written: since the
    // monitor started, or since it showed up in `home.json`.
    const seen = source === "startup" ? startedAt : now().toISOString();
    let added = false;
    for (const nest of nests) {
      if (nestHealth.has(nest.id)) continue;
      nestHealth.set(nest.id, { id: nest.id, slug: nest.slug, pendingSince: seen });
      added = true;
    }
    if (added) void writeHealth().catch(() => undefined);
    for (const [id, watcher] of watchSets) {
      if (registered.has(id)) continue;
      watcher.close();
      watchSets.delete(id);
      forget(id);
    }
    for (const nest of nests) {
      // Watched, then refreshed: the refresh covers what changed before the watcher was up, and
      // the watcher what changed after. The refresh clears the Nest's pending mark (`refreshOne`).
      // Refresh even if watching failed. If a Nest is gone or its refresh otherwise fails,
      // leave it pending for a later check and continue with the other Nests.
      await watchOnce(nest).catch(() => undefined);
      if (stopping) return;
      // A Nest dropped during this refresh is watched by now, so that read's cleanup forgets it.
      await queueRefresh(nest, source).catch(() => markPending(nest.id));
      if (stopping) return;
    }
    removeOldMark();
    await writeHealth();
  };

  const scheduleRegistryRefresh = () => {
    if (registryTimer) clearTimeout(registryTimer);
    registryTimer = setTimeout(() => {
      registryTimer = undefined;
      void refreshRegistry("periodic").catch(() => writeHealth());
    }, debounceMs);
  };

  /**
   * Wait only for pending Nests and refresh any that still need it. Skip Nests removed from
   * `home.json` or disk. Return false if a refresh fails or time runs out before it can start.
   */
  const finishChanges = async (timeUp: () => boolean): Promise<boolean> => {
    const nests = await loadRegisteredNests(options.homePath);
    const finished = await Promise.all(
      nests.map(async (nest) => {
        if (!isPending(nest.id)) return true;
        await queues.get(nest.id)?.catch(() => undefined);
        // The queued refresh may already have recorded the changes.
        if (!isPending(nest.id)) return true;
        if (timeUp()) return false;
        try {
          await stat(nest.rootPath);
          // Refresh directly because the queue stops accepting work during shutdown.
          await refreshOne(nest, "daemon");
          return true;
        } catch (error) {
          return fileErrorCode(error) === "ENOENT" && !existsSync(nest.rootPath);
        }
      }),
    );
    return finished.every(Boolean);
  };

  /**
   * Write the marker before refreshing so it survives a forced exit. A refresh can still finish
   * after the deadline, when another monitor may hold the lock. Check the marker's timestamp
   * before removing it so we don't clear a newer warning.
   */
  const finishChangesInTime = async () => {
    // The dev build waits only 5s for the lock. It refreshes every Nest on startup, as does
    // the paused monitor if the dev build fails to start.
    if (end === "paused" || end === "taken-over") return;
    // A periodic refresh or trash purge can run even when nothing changed.
    if (!anyPending()) {
      // Before we read the Nest list, we can't tell whether an old marker still applies.
      if (nestHealth.size > 0) removeOldMark();
      await markRemoved;
      return;
    }
    await markRemoved;
    const markedAt = now();
    await writeUnfinishedChanges(stateFolder, markedAt).catch(() => undefined);
    let timeUp = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finishing = finishChanges(() => timeUp)
      .then((finished) => (finished ? clearUnfinishedChanges(stateFolder, markedAt) : undefined))
      .catch(() => undefined);
    await Promise.race([
      finishing,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timeUp = true;
          resolve();
        }, options.finishChangesMs ?? FINISH_CHANGES_MS);
      }),
    ]);
    clearTimeout(timer);
  };

  /** The last save comes after the last refresh, and both share one deadline. */
  const finishInTime = async () => {
    history.beginStop();
    const deadline = AbortSignal.timeout(options.finishChangesMs ?? FINISH_CHANGES_MS);
    await finishChangesInTime();
    // The dev build waits only 5s for the lock, and saves the changes itself.
    await history.stop(end === "paused" || end === "taken-over" ? null : deadline);
  };

  const stopChats = async () => {
    if (!chats) return;
    const handOver =
      end !== undefined && (await options.handsOverChatsService?.(end).catch(() => false));
    await (handOver ? chats.handOver() : chats.stop()).catch(() => undefined);
  };

  const letGo = async () => {
    await healthWrites;
    await clearDaemonHealth(stateFolder).catch(() => undefined);
    await releaseLock().catch(() => undefined);
  };

  // Every caller gets the first stop's promise: a signal starts it without waiting, and the
  // `finally` below must still wait for it to clear the status before the process exits.
  let stopDone: Promise<void> | undefined;
  const stop = () => (stopDone ??= stopOnce());
  const stopOnce = async () => {
    stopping = true;
    purgeWait.abort();
    clearInterval(heartbeat);
    clearInterval(purgeInterval);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    if (registryTimer) clearTimeout(registryTimer);
    registryTimer = undefined;
    registryWatcher?.close();
    registryWatcher = undefined;
    // Report "stopping" first so `stopLockHolder` allows time for both waits.
    await writeHealth("stopping").catch(() => undefined);
    // Keep watchers open during the write to catch changes made just before shutdown.
    for (const watcher of watchSets.values()) watcher.close();
    watchSets.clear();
    await Promise.all([finishInTime(), stopChats(), wordIndexes?.stop()]);
    await letGo();
  };

  let end: MonitorEnd | undefined;
  const onSignal = () => {
    if (stopping) {
      void letGo().finally(() => process.exit(0));
      return;
    }
    end ??= "signal";
    void stop();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  let poll: ReturnType<typeof setInterval> | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  let purgeInterval: ReturnType<typeof setInterval> | undefined;
  try {
    // Written before the first refresh, which can take many seconds on a big Nest, so `install`
    // sees it running. Then the heartbeat keeps it fresh, also while a refresh runs.
    await writeHealth();
    heartbeat = setInterval(() => {
      void writeHealth().catch(() => undefined);
      if (savesHistory) void history.check();
    }, heartbeatMs);
    // Started with the monitor, not after the first refresh, which can take long on a big Nest.
    if (options.chatsService && !stopping)
      chats = superviseChatsService(options.chatsService, stateFolder);
    // A stop request counts from now on too, since the status already says it's running.
    let polling = false;
    const stopped = new Promise<void>((resolve) => {
      poll = setInterval(() => {
        // A slow disk can make one check outlast the interval: the next waits for it.
        if (polling) return;
        polling = true;
        void (async () => {
          if (!stopping && (await consumeDaemonStopRequest(stateFolder))) {
            end ??= "stop-requested";
            await stop();
          }
          const reason = stopping ? null : await options.yieldWhen?.().catch(() => null);
          if (reason && !stopping) {
            end ??= reason;
            await stop();
          }
          if (stopping) resolve();
        })().finally(() => {
          polling = false;
        });
      }, 100);
    });
    // Watched before the startup refresh, so a Nest added while it runs isn't missed until the
    // next periodic refresh: the status already says it's running.
    const nidoPath = join(options.homePath, ".nido");
    // Reading home.json can be reported as a change to it, as on Windows with last-access updates.
    const registryStamps = createChangeStamps();
    registryWatcher = watch(nidoPath, (eventType, filename) => {
      if (filename?.toString() !== "home.json") return;
      void registryStamps
        .changed(eventType, nidoPath, "home.json")
        .catch(() => true)
        .then((changed) => {
          if (changed && !stopping) scheduleRegistryRefresh();
        });
    });
    registryWatcher.on("error", () => scheduleRegistryRefresh());
    await registryStamps.seed(nidoPath);
    await refreshRegistry("startup");
    if (!stopping) {
      purge();
      savesHistory = true;
      void history.check();
      options.onReady?.();
      // The monitor watches only Nests. Search reads changed repository files directly.
      wordIndexes?.changed(REPOSITORIES);
      interval = setInterval(() => {
        wordIndexes?.changed(REPOSITORIES);
        void refreshRegistry("periodic").catch(() => writeHealth());
      }, integrityIntervalMs);
      purgeInterval = setInterval(purge, trashPurgeIntervalMs);
    }
    await stopped;
  } finally {
    clearInterval(poll);
    clearInterval(interval);
    clearInterval(purgeInterval);
    clearInterval(heartbeat);
    await stop();
    // Keep handling signals through shutdown so a second signal still clears the status and lock.
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
  return end ?? "stop-requested";
}

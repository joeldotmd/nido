import {
  housekeepingDue,
  isQuiet,
  measureHistories,
  repairLookups,
  retryDelayMs,
  type RunningChange,
  tidyHistories,
  type VersioningContext,
  writeHistoryState,
} from "@nido/core/versioning-write";
import { type NestHistory, nextSaveAt } from "./history-nest.js";

export type HistoryHousekeeper = {
  /** Starts what's due in one of these Nests, and cancels work that's in the way of a big change. */
  check(context: VersioningContext, nests: readonly NestHistory[]): Promise<void>;
  /** The next quiet moment tries again. */
  cancel(): void;
  /** Cancels the work in this Nest, or in any without one, and waits until Git has ended. */
  release(nest?: NestHistory): Promise<void>;
  idle(): Promise<void>;
};

/**
 * Counts and packs the histories of one Nest at a time and repairs their lookup files, while
 * nothing is being saved there. Saves never wait for it longer than Git needs to end.
 */
export function createHistoryHousekeeper(options: {
  now: () => Date;
  clock: () => number;
  /** Packs a Nest's histories: Core's `tidyHistories`. Tests wrap it. */
  tidy?: typeof tidyHistories | undefined;
  /** Repairs a Nest's lookup files: Core's `repairLookups`. Tests wrap it. */
  repair?: typeof repairLookups | undefined;
  runningChanges: (nest: NestHistory) => Promise<RunningChange[]>;
  isWholeSaveRunning: () => boolean;
  publish: (nest: NestHistory) => void;
}): HistoryHousekeeper {
  const { now, clock, runningChanges, isWholeSaveRunning, publish } = options;
  const tidy = options.tidy ?? tidyHistories;
  const repair = options.repair ?? repairLookups;
  let job: { nest: NestHistory; cancel: AbortController; done: Promise<void> } | null = null;

  const dueIn = ({ size, state }: NestHistory) =>
    size && state ? housekeepingDue(size, state, now()) : null;

  const isQuietIn = (nest: NestHistory) =>
    !isWholeSaveRunning() && isQuiet(clock(), nextSaveAt(nest));
  const canTidy = (nest: NestHistory) => dueIn(nest) !== null && isQuietIn(nest);
  const canRepair = (nest: NestHistory) =>
    nest.isLookupBehind && nest.lookupNotBefore <= clock() && isQuietIn(nest);

  /** Its failures don't hold back packing. Until it works, readers take more from Git. */
  const repairIn = async (context: VersioningContext, nest: NestHistory, signal: AbortSignal) => {
    try {
      await repair(context, nest.nest.id, signal);
      nest.isLookupBehind = false;
      nest.lookupFailures = 0;
    } catch {
      signal.throwIfAborted();
      nest.lookupFailures += 1;
      nest.lookupNotBefore = clock() + retryDelayMs(nest.lookupFailures);
    }
  };

  const measure = async (context: VersioningContext, nest: NestHistory, signal: AbortSignal) => {
    nest.size = await measureHistories(context, nest.nest.id, signal);
    nest.sizeBytes = nest.size.totalBytes;
    publish(nest);
  };

  const run = async (context: VersioningContext, nest: NestHistory, signal: AbortSignal) => {
    if (canRepair(nest)) await repairIn(context, nest, signal);
    if (nest.tidyNotBefore > clock()) return;
    if (nest.size === null) await measure(context, nest, signal);
    const kind = dueIn(nest);
    if (kind === null || !canTidy(nest)) return;
    if ((await runningChanges(nest)).length > 0) return;
    signal.throwIfAborted();
    const { id } = nest.nest;
    const result = await tidy(context, id, kind, signal);
    if (result.status === "no-room") {
      const { neededBytes, freeBytes } = result;
      nest.noRoom = { neededBytes, freeBytes };
      wait(nest);
      if (result.packed) nest.size = null;
      publish(nest);
      return;
    }
    nest.noRoom = null;
    nest.tidyFailures = 0;
    if (nest.state) {
      const at = now().toISOString();
      const cleanedAt = kind === "clean" ? at : nest.state.cleanedAt;
      const state = { ...nest.state, packedAt: at, cleanedAt };
      await writeHistoryState(context.homePath, id, state);
      nest.state = state;
    }
    nest.size = null;
    await measure(context, nest, signal);
  };

  const wait = (nest: NestHistory) => {
    nest.tidyFailures += 1;
    nest.tidyNotBefore = clock() + retryDelayMs(nest.tidyFailures);
  };

  const release = async (nest?: NestHistory) => {
    if (!job || (nest && job.nest !== nest)) return;
    job.cancel.abort();
    await job.done;
  };

  return {
    async check(context, nests) {
      if (job) {
        const { nest, cancel } = job;
        const isInTheWay =
          !nests.includes(nest) ||
          (await runningChanges(nest).then(
            (changes) => changes.length > 0,
            () => false,
          ));
        if (isInTheWay) cancel.abort();
        return;
      }
      const canMeasureOrTidy = (nest: NestHistory) =>
        nest.tidyNotBefore <= clock() && (nest.size === null || canTidy(nest));
      const next = nests.find(
        (nest) => !nest.isBusy && (canRepair(nest) || canMeasureOrTidy(nest)),
      );
      if (!next) return;
      const cancel = new AbortController();
      const done = run(context, next, cancel.signal)
        .catch(() => {
          if (!cancel.signal.aborted) wait(next);
        })
        .finally(() => {
          job = null;
        });
      job = { nest: next, cancel, done };
    },
    cancel: () => job?.cancel.abort(),
    release,
    async idle() {
      await job?.done;
    },
  };
}

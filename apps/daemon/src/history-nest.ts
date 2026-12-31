import type { RegisteredNest } from "@nido/core";
import {
  type HistoryStatus,
  isHistoryOn,
  type VersionHistorySettings,
} from "@nido/core/versioning";
import {
  type HistorySize,
  type HistoryState,
  nextSave,
  type SaveProgress,
  type SaveReason,
  type UnsavedChanges,
} from "@nido/core/versioning-write";

/** The notice for files whose newest text is in no version, because they can't be read. */
const FILES_UNREADABLE = "files-unreadable";

/** The notice for histories that take up more than the Nest's warning limit. */
const HISTORY_LARGE = "history-large";

/** The notice for histories that can't be packed, because a second copy doesn't fit on the disk. */
const NO_ROOM_TO_PACK = "no-room-to-pack";

const GB = 1024 ** 3;

/** The notice for a damaged history that was moved away. */
export const SET_ASIDE = "history-set-aside";

/** Who asked for a save, and what they wrote about it. */
export type SaveRequest = { client?: string; note?: string };
export type SaveRequestResult =
  { outcome: "saved" | "unchanged" } | { outcome: "failed"; code: string };

export type WaitingRequest = SaveRequest & { resolve: (result: SaveRequestResult) => void };

/** What the saver knows about a Nest. Times are on its own clock, in milliseconds. */
export type NestHistory = {
  nest: RegisteredNest;
  /** Null until `nest.json` could be read once. */
  settings: VersionHistorySettings | null;
  settingsStamp: string | null | undefined;
  settingsUnreadable: boolean;
  /** Whether `state` was read since this monitor may write. */
  isLoaded: boolean;
  state: HistoryState | null;
  /** When it was turned on, until the first `state` holds it. */
  turnedOnAt: string | null;
  /** Whether `state` was read for a Nest that's off. */
  isReadWhileOff: boolean;
  unsaved: UnsavedChanges | null;
  /** A whole save to make. A limited one can come first unless it's `required`. */
  whole: { reason: SaveReason; required: boolean } | null;
  wasInterrupted: boolean;
  lastWholeAt: number | null;
  requests: WaitingRequest[];
  isBusy: boolean;
  isSaving: boolean;
  firstVersion: SaveProgress | null;
  isCatchingUp: boolean;
  hasCleanLocks: boolean;
  failures: number;
  notBefore: number;
  pause: string | null;
  /** When each running change was first in the way of a save. */
  runningSince: Map<string, number>;
  isBlocked: boolean;
  /** Changes whose files the last save left as they were. */
  held: ReadonlySet<string>;
  heldCheckAt: number;
  stuck: "move-stuck" | "change-stuck" | null;
  /** Where damaged histories were moved to, as the status gives it. */
  setAside: readonly string[];
  /** The last save couldn't read some of Nido's own records, and the log never mentions those. */
  hasOldRecords: boolean;
  /** When to try the files again that saves couldn't read, and how often that was in vain. */
  unreadCheckAt: number;
  unreadTries: number;
  /** How often in a row the catalog couldn't be refreshed before a save. */
  refreshFailures: number;
  /** The last limited save couldn't do without a whole one, and none has worked since. */
  needsWholeAgain: boolean;
  lastSavedAt: string | null;
  /** Null when a version was written since the histories were last counted. */
  size: HistorySize | null;
  /** The size to show, which stays while they're counted again. */
  sizeBytes: number | null;
  /** What the last whole save left out. */
  excludedPages: number;
  repositories: number;
  noRoom: { neededBytes: number; freeBytes: number } | null;
  /** How often in a row packing didn't work, and when to try again. */
  tidyFailures: number;
  tidyNotBefore: number;
  /** A lookup file may miss versions. True at the start, because nothing else tells. */
  isLookupBehind: boolean;
  /** How often in a row the lookup files couldn't be repaired, and when to try again. */
  lookupFailures: number;
  lookupNotBefore: number;
  publishedAs: string;
  publishing: Promise<void>;
};

export function newNestHistory(nest: RegisteredNest): NestHistory {
  return {
    nest,
    settings: null,
    settingsStamp: undefined,
    settingsUnreadable: false,
    isLoaded: false,
    state: null,
    turnedOnAt: null,
    isReadWhileOff: false,
    unsaved: null,
    whole: null,
    wasInterrupted: false,
    lastWholeAt: null,
    requests: [],
    isBusy: false,
    isSaving: false,
    firstVersion: null,
    isCatchingUp: false,
    hasCleanLocks: false,
    failures: 0,
    notBefore: -Infinity,
    pause: null,
    runningSince: new Map(),
    isBlocked: false,
    held: new Set(),
    heldCheckAt: 0,
    stuck: null,
    setAside: [],
    hasOldRecords: false,
    unreadCheckAt: -Infinity,
    unreadTries: 0,
    refreshFailures: 0,
    needsWholeAgain: false,
    lastSavedAt: null,
    size: null,
    sizeBytes: null,
    excludedPages: 0,
    repositories: 0,
    noRoom: null,
    tidyFailures: 0,
    tidyNotBefore: -Infinity,
    isLookupBehind: true,
    lookupFailures: 0,
    lookupNotBefore: -Infinity,
    publishedAs: "",
    publishing: Promise.resolve(),
  };
}

export const isOn = (nest: NestHistory): boolean =>
  nest.settings !== null && isHistoryOn(nest.settings);

export function refuseRequests(nest: NestHistory, code: string): void {
  for (const { resolve } of nest.requests.splice(0)) resolve({ outcome: "failed", code });
}

/** `-Infinity` means as soon as possible, and null that nothing waits. */
export function nextSaveAt({ settings, whole, requests, unsaved, notBefore }: NestHistory) {
  if (settings === null) return null;
  if (whole || requests.length > 0) return notBefore;
  return unsaved && Math.max(nextSave(unsaved, settings).at, notBefore);
}

/** The Nest's status, still with times on the saver's clock. */
export function statusOf(
  nest: NestHistory,
  isStopping: boolean,
): Omit<HistoryStatus, "schema" | "nestId" | "updatedAt" | "unsavedSince" | "nextSaveAt"> & {
  unsavedSince: number | null;
  nextSaveAt: number | null;
} {
  const { isSaving, isBlocked, pause, unsaved, whole, sizeBytes, noRoom } = nest;
  const codes = [
    nest.stuck,
    nest.settingsUnreadable ? "settings-unreadable" : null,
    nest.state?.unread.length ? FILES_UNREADABLE : null,
  ].flatMap((code) => (code === null ? [] : [{ code }]));
  const limitBytes = nest.settings ? Math.round(nest.settings.warningLimitGB * GB) : Infinity;
  const isLarge = sizeBytes !== null && sizeBytes > limitBytes;
  const sizes = [
    ...(isLarge ? [{ code: HISTORY_LARGE, sizeBytes, limitBytes }] : []),
    ...(noRoom ? [{ code: NO_ROOM_TO_PACK, ...noRoom }] : []),
  ];
  const places = nest.setAside.map((place) => ({ code: SET_ASIDE, place }));
  const dueAt = isStopping || isSaving || isBlocked ? null : nextSaveAt(nest);
  return {
    state: isSaving ? "saving" : pause !== null ? "paused" : unsaved || whole ? "unsaved" : "saved",
    lastSavedAt: nest.lastSavedAt,
    pause: pause === null ? null : { code: pause },
    sizeBytes,
    firstVersion: isSaving ? nest.firstVersion : null,
    excludedPages: nest.excludedPages,
    repositories: nest.repositories,
    notices: [...codes, ...sizes, ...places],
    unsavedSince: unsaved?.firstAt ?? null,
    // Something due at once has no time of its own.
    nextSaveAt: dueAt === -Infinity ? null : dueAt,
  };
}

// Writing saved versions. Only the monitor may import this.
export {
  activityLogEnd,
  type ChangedPaths,
  changedPaths,
  LIMITED_SAVE_MAX_PATHS,
  RECORD_PATHS,
} from "./changed-paths.js";
export { type DeviceIdentity, ensureDeviceIdentity } from "./device-identity.js";
export {
  type OpenedHistory,
  openHistory,
  removeGitLocks,
  withHistoryLock,
} from "./history-store.js";
export {
  type HistorySize,
  housekeepingDue,
  type HousekeepingResult,
  measureHistories,
  tidyHistories,
} from "./housekeeping.js";
export { writeHistoryStatus } from "./history-status.js";
export {
  type HistoryState,
  readHistoryState,
  saveRulesMark,
  writeHistoryState,
} from "./history-state.js";
export { repairLookups } from "./lookup-file.js";
export { listRunningChanges, type RunningChange } from "./running-changes.js";
export type { FileFacts, SaveWarning } from "./save-file-list.js";
export type { SaveReason, SaveText, VersionChange } from "./save-message.js";
export {
  type HistorySaveResult,
  saveNestHistory,
  type SaveNestInput,
  type SaveNestResult,
  type SaveProgress,
} from "./save-nest.js";
export {
  addChange,
  CHANGE_LIMIT_MS,
  isDailySaveDue,
  isQuiet,
  joinChanges,
  nextSave,
  retryDelayMs,
  type UnsavedChanges,
} from "./save-timing.js";
export { saveSnapshot, type SnapshotInput, type SnapshotResult } from "./save-snapshot.js";
export {
  type HistoryAccess,
  openVersioning,
  type OpenVersioningOptions,
  prepareHistoryFolders,
  type VersioningContext,
} from "./versioning-context.js";
export { takeWriterLock } from "./writer-lock.js";

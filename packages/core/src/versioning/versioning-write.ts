// Writing saved versions. Only the monitor may import this.
export { type DeviceIdentity, ensureDeviceIdentity } from "./device-identity.js";
export {
  type OpenedHistory,
  openHistory,
  removeGitLocks,
  withHistoryLock,
} from "./history-store.js";
export {
  saveSnapshot,
  type SnapshotFile,
  type SnapshotInput,
  type SnapshotResult,
  type SnapshotWarning,
} from "./save-snapshot.js";
export {
  type HistoryAccess,
  openVersioning,
  type OpenVersioningOptions,
  prepareHistoryFolders,
  type VersioningContext,
} from "./versioning-context.js";

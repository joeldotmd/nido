// Writing saved versions. Only the monitor may import this.
export { type DeviceIdentity, ensureDeviceIdentity } from "./device-identity.js";
export {
  type OpenedHistory,
  openHistory,
  removeGitLocks,
  withHistoryLock,
} from "./history-store.js";
export type { FileFacts, SaveWarning } from "./save-file-list.js";
export { saveSnapshot, type SnapshotInput, type SnapshotResult } from "./save-snapshot.js";
export {
  type HistoryAccess,
  openVersioning,
  type OpenVersioningOptions,
  prepareHistoryFolders,
  type VersioningContext,
} from "./versioning-context.js";

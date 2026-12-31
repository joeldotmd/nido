// Reading saved versions. Everything that writes is in `versioning-write.ts`.
export {
  type FirstVersionRoom,
  firstVersionRoom,
  type FreeBytes,
  freeBytesAt,
} from "./disk-space.js";
export { HISTORY_BRANCH, openHistoryForReading } from "./history-store.js";
export { type HistoryStatus, readHistoryStatus } from "./history-status.js";
export { historyNoticeText, historyPauseText, otherWriterText } from "./history-texts.js";
export type { SavedFile, SavedVersion } from "./read/saved-version.js";
export { type NestVersions, readNestVersions } from "./read/version-lookup.js";
export { type SavePause, savePauseText } from "./save-pause.js";
export {
  parseVersionHistorySettings,
  type VersionHistorySettings,
} from "./version-history-settings.js";
export {
  openVersioningForReading,
  type OpenVersioningForReadingOptions,
  type VersioningReader,
} from "./versioning-context.js";
export {
  VersioningError,
  type VersioningErrorCode,
  versioningErrorText,
} from "./versioning-errors.js";
export {
  homeHistoryPaths,
  type HistoryLockPaths,
  type HistoryPaths,
  type HomeHistoryPaths,
  nestHistoryPaths,
  type NestHistoryPaths,
  versioningRoot,
} from "./versioning-paths.js";
export { type HistoryWriter, readHistoryWriter } from "./writer-lock.js";

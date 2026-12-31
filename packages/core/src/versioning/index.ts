// Reading saved versions. Everything that writes is in `versioning-write.ts`.
export { HISTORY_BRANCH, openHistoryForReading } from "./history-store.js";
export { type SavePause, savePauseText } from "./save-pause.js";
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
} from "./versioning-paths.js";

// Reading saved versions. Everything that writes is in `versioning-write.ts`.
export {
  type FirstVersionRoom,
  firstVersionRoom,
  type FreeBytes,
  freeBytesAt,
} from "./disk-space.js";
export {
  excludedPages,
  listCurrentFiles,
  listExcludedPages,
  measureFirstVersion,
} from "./current-files.js";
export { HISTORY_BRANCH, openHistoryForReading } from "./history-store.js";
export { type HistoryStatus, readHistoryStatus } from "./history-status.js";
export {
  allSavedText,
  alreadyOffText,
  alreadyOnText,
  excludedByText,
  excludedPagesText,
  firstVersionNeedsYesText,
  firstVersionProgressText,
  firstVersionQuestion,
  firstVersionText,
  forgottenWriterText,
  historyLargeText,
  versionsDamagedText,
  unregisteredNestText,
  unknownWriterText,
  noAccessToFolderText,
  notAFolderText,
  nestUnreadableText,
  nestFileDeniedText,
  nestFileBusyText,
  filesUnreadableText,
  historyNoticeText,
  historyOffText,
  historyOnText,
  historyPauseText,
  MONITOR_NOT_INSTALLED_TEXT,
  MONITOR_STOPPED_TEXT,
  noRoomForFirstVersionText,
  nestFileMistakeText,
  noAccessText,
  noExcludedPagesText,
  noRoomToPackText,
  OTHER_ACCOUNT_SAVES_TEXT,
  outsideNestText,
  otherWriterText,
  ownGitText,
  ownRepositoriesText,
  SAVE_FAILED_TEXT,
  SAVING_NOW_TEXT,
  startingText,
  statusFolderText,
  turnedOffText,
  unsavedText,
} from "./history-texts.js";
export { lookBackText } from "./look-back-texts-proposed.js";
export { ownerName } from "./history-owner.js";
export { readNestFileMistake } from "./nest-file-mistake.js";
export { type NestHistoryFacts, readNestHistory } from "./nest-history.js";
export { NestSettingsError, turnNestHistory } from "./nest-history-settings.js";
export {
  compareFiles,
  type ComparedFile,
  type Comparison,
  currentFileToCompare,
  type LineChange,
  savedFileToCompare,
} from "./read/compare-versions.js";
export { type DeletedItem, listDeletedItems } from "./read/deleted-items.js";
export { type DifferentFile, listDifferentFiles, listFolderFiles } from "./read/different-files.js";
export { type FileLookup, findFileAt, newestPath } from "./read/file-at-version.js";
export type { FolderVersion } from "./read/folder-versions.js";
export {
  type FileVersion,
  findItemVersions,
  type ItemQuery,
  type ItemVersions,
} from "./read/item-versions.js";
export {
  fileInVersion,
  findVersions,
  type FoundVersion,
  readSavedContent,
  type SavedContent,
} from "./read/saved-content.js";
export type { SavedFile, SavedVersion } from "./read/saved-version.js";
export { type NestVersions, readNestVersions } from "./read/version-lookup.js";
export { missingFolder } from "./save-file-list.js";
export { findReplacedFolder, findReplacedStatusFolder } from "./replaced-folder.js";
export { pauseForSettings, type SavePause, savePauseText } from "./save-pause.js";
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
export { sizeText } from "./size-text.js";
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

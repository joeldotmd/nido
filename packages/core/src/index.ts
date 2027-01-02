export * from "./templates/index.js";
export * from "./content/index.js";
export * from "./access/index.js";
export * from "./action-runs/index.js";
export type { Root } from "./nests/roots.js";
export { placeOfPath, type PlaceOfPath } from "./nests/place-of-path.js";
export {
  listNestSummaries,
  nestDisplayName,
  type NestDetailsFileSystem,
  readNestMetadata,
} from "./nests/nest-details.js";
export {
  adoptNest,
  checkHomeOwner,
  NestChangeError,
  NOT_HOME_OWNER_MESSAGE,
  unregisterNest,
  type AdoptNestOptions,
  type AdoptNestResult,
  type NestChangeRefusal,
  type UnregisterNestOptions,
  type UnregisterNestResult,
} from "./nests/home-nests.js";
export type { AdoptFolderPlan } from "./nests/adopt-folder.js";
export { nestPlaceOwner, type NestPlaceOwner } from "./nests/nest-place-owner.js";
export * from "./utils/id.js";
export { replaceControlCharacters } from "./utils/control-characters.js";
export * from "./setup/presets/index.js";
export * from "./setup/types.js";
export * from "./setup/schemas.js";
export {
  beginSetup,
  buildApproval,
  createSetupBlueprint,
  executeSetupBlueprint,
} from "./setup/setup.js";
export type { SetupFileSystem } from "./setup/execution/execution.js";
export { getSetupBlueprintFileDiff, type DiffChunk } from "./setup/diff.js";
export {
  HomeLocatorReadError,
  homeLocatorPath,
  readHomeLocator,
  saveHomeLocator,
  type HomeLocator,
} from "./setup/home-locator.js";
export {
  isTrustedHostname,
  LOOPBACK_HOSTNAMES,
  parseTrustedHosts,
  webEnvPath,
} from "./setup/web-env.js";
export {
  expandHome,
  normalizeHomeBasePath,
  normalizeHomePath,
  slugifyNestName,
  type NormalizedHomeBasePath,
} from "./setup/path.js";
export { processAccount } from "./filesystem/process-account.js";
export type { FileSystem, FileSystemDetails, FileSystemEntry } from "./filesystem/filesystem.js";
export {
  currentProcessIdentity,
  isProcessAlive,
  isProcessRunning,
  type ProcessIdentity,
} from "./filesystem/process-liveness.js";
export { windowsProcessStartTime } from "./filesystem/windows-processes.js";
export { writeTextFileAtomic } from "./filesystem/atomic-write.js";
export { isNidoName } from "./filesystem/nest-exclusions.js";
export {
  fileErrorCode,
  isMissingPathError,
  isPermissionError,
  plainFileErrorReason,
} from "./filesystem/file-errors.js";
export { watchDirectoryTree, type DirectoryWatchSet } from "./filesystem/directory-watch.js";
export { createChangeStamps, type ChangeStamps } from "./filesystem/change-stamps.js";
export {
  daemonHealthPath,
  isDaemonHealth,
  readDaemonHealth,
  unfinishedChangesPath,
  type DaemonHealth,
  type DaemonNestHealth,
  type DaemonRole,
} from "./daemon/daemon-health.js";
export {
  chatsStateFolder,
  chatsStatePlaces,
  type ChatsStatePlaces,
  type ChatsThreadPlaces,
} from "./chats/chats-places.js";
export {
  chatsServiceLockHolder,
  chatsServicePlaces,
  ChatsServiceHealthSchema,
  readChatsServiceHealth,
  readChatsServiceLock,
  type ChatsServiceHealth,
  type ChatsServicePlaces,
} from "./chats/chats-service.js";
export {
  TranscriptWriteError,
  writeTranscript,
  type TranscriptWriteErrorCode,
  type TranscriptWriteResult,
} from "./chats/transcript-write.js";
export {
  daemonServicePath,
  daemonStateFolder,
  daemonStateKey,
  isDaemonServiceInstalled,
  noDaemonStateFolderMessage,
  supportsDaemonService,
  webServicePath,
  type DaemonServiceLocation,
} from "./daemon/daemon-places.js";
export {
  DAEMON_HEARTBEAT_MS,
  DAEMON_NOT_RESPONDING_MS,
  daemonState,
  isDaemonUpToDate,
  readDaemonState,
  type DaemonState,
} from "./daemon/daemon-state.js";
export {
  daemonDisplayState,
  daemonStateLabel,
  type DaemonDisplayState,
  type DaemonStateName,
} from "./daemon/daemon-state-labels.js";
export type {
  HomeAnswer,
  HomeMonitor,
  HomeMonitorNest,
  NidoCopy,
} from "./daemon/daemon-contract.js";
export { INSTALLED_COPY_MARKER, nidoCopyAt } from "./daemon/nido-copy.js";
export {
  handoverRecordPath,
  isHandoverRecord,
  isPausedRecord,
  isRecordedProcess,
  isSameProcess,
  isTakenOverNote,
  pausedRecordPath,
  readHandoverRecord,
  readPausedRecord,
  readRecordFile,
  readTakenOverNote,
  takenOverNotePath,
  takenOverNotesFolder,
  type HandoverRecord,
  type PausedRecord,
  type RecordedProcess,
  type TakenOverNote,
} from "./daemon/daemon-handover.js";
export {
  olderMonitorAt,
  olderMonitorFolder,
  olderMonitorStopRequestPath,
} from "./daemon/older-monitor.js";
export * from "./settings/index.js";
export { formatDuration, type DurationText } from "./durations.js";

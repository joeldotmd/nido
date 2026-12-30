// Entry for the engine, which runs agents over ACP. It runs in Bun, never in the browser.
export {
  startAgentProcess,
  type AgentExit,
  type AgentProcess,
  type AgentProcessEvent,
  type AgentProcessOptions,
} from "./process/agent-process";
export { inOwnFolder } from "./process/own-folder";
export {
  claudeCodeOptions,
  claudeCodeCommand,
  claudeCodeModeWords,
  claudeCodeRiskyModes,
  claudeCodeSessionAfterError,
  claudeCodeStartMode,
  claudeCodeStartNotice,
  claudeProgramEnv,
  claudeCodeThinkingDisplay,
  claudeCodeTodoTools,
  claudeIsTooOld,
  findClaudeProgram,
  readClaudeProgram,
  type ClaudeProgram,
} from "./agents/claude-code";
export { findClaudeAgent } from "./agents/claude-code-sessions";
export { Favorites } from "./agents/favorites";
export { AgentInstalls, type AgentInstallsOptions } from "./agents/agent-installs";
export { userSetsClaudeVariable } from "./agents/claude-user-settings";
export {
  installAdapter,
  type AdapterCommand,
  type InstallAdapterOptions,
  type InstalledAdapter,
  installedAdapterCommand,
  installableAgentName,
  type InstallFailure,
  type InstallResult,
} from "./agents/adapter-install";
export { Uploads, type ByteBody } from "./attachments/uploads";
export { supportedAgent } from "./agents/supported-agents";
export { SpeechInstalls, type SpeechInstallsOptions } from "./speech/speech-install";
export { Dictations } from "./speech/dictations";
export { SpeechProcess, type SpeechProcessOptions } from "./speech/speech-process";
export { ChatIndex, type SkippedTranscript } from "./index/chat-index";
export { openChatIndex, type OpenedChatIndex, type ReadTranscripts } from "./index/open";
export {
  IndexedTranscriptSchema,
  IndexedTurnSchema,
  type ChatListEntry,
  type IndexedRow,
  type IndexedTranscript,
  type IndexedTurn,
} from "./index/records";
export { agentMessageMaxBytes, type JsonRpcMessage } from "./process/messages";
export { appendEvents, clearEvents, readEvents } from "./thread-state/events";
export {
  queuedUploads,
  readThreadState,
  ThreadStateFileSchema,
  writeThreadState,
  type NewThreadStateFile,
  type ThreadStateFile,
} from "./thread-state/state";
export {
  readSteps,
  saveStep,
  stepResponseMaxBytes,
  StepRecordSchema,
  type StepInput,
  type StepRecord,
} from "./thread-state/steps";
export {
  checkpointLargeFileBytes,
  openFolderCheckpoints,
  type Checkpoint,
  type CheckpointChange,
  type CheckpointCheck,
  type CheckpointLeftOut,
  type FolderCheckpoints,
} from "./checkpoints/checkpoints";
export type { CheckpointFolder } from "./checkpoints/database";
export type { ChatsHost } from "./host";
export { Chat, type SentMessage } from "./engine/chat";
export { ChatThreads, type ChatThreadsOptions } from "./threads/chat-threads";
export { ChatsRequestError, type ChatsRequestErrorCode } from "./threads/request-error";
export { timelineWindow, type ChatMoment } from "./threads/timeline-window";
export { ChatsEngine, type OpenChat } from "./engine/engine";
export type { ChatEvents, EventListener } from "./engine/events";
export { AgentStartError } from "./engine/options";
export type {
  EngineAgent,
  EngineLog,
  EngineLogEvent,
  EngineOptions,
  ProcessIdentity,
  RestartWait,
} from "./engine/options";
export type {
  Transcript,
  TranscriptHead,
  TranscriptRow,
  TranscriptTurn,
} from "./transcript/format";
export { transcriptFolder, transcriptPath } from "./transcript/place";
export {
  indexedTranscript,
  readTranscript,
  transcriptRows,
  TranscriptReadError,
} from "./transcript/read";
export { TranscriptFile, type TurnEnd, type TurnStart } from "./transcript/transcript-file";
export { transcriptText } from "./transcript/write";

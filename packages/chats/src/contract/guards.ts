// Small checks for the Chats answers and events the browser reads. The browser imports these and
// the contract's types, never the zod schemas, so zod stays out of its bundle. Keep this module's
// imports type-only.
//
// The API is local and trusted, so these check every top-level field and each kind's own fields,
// not every limit: the schemas refuse more than the guards do, never less.

import type {
  AgentAdapter,
  AgentInstallAnswer,
  AgentListAnswer,
  AgentSummary,
  InstallAsker,
  FolderCheckAnswer,
  NewThreadAnswer,
  RequestAnswered,
  SendMessageAnswer,
  StepAnswer,
  StopAnswer,
  ThreadAnswer,
  ThreadListAnswer,
  TimelineWindow,
  WaitingMessageAnswer,
} from "./api";
import type { Attachment, AttachmentKind, MessageFile, UploadRemoved } from "./attachments";
import type { AgentChoice, FileChange } from "./basics";
import type { ChatsEvent } from "./events";
import type { AgentInstallEvent, InstallEnd, InstallFailureReason, InstallStep } from "./installs";
import type {
  AgentEffort,
  AgentMode,
  AgentModel,
  AgentOptionsAnswer,
  FavoritesAnswer,
  RecentChoice,
} from "./options";
import type { ThreadHead, ThreadState, WaitingMessage } from "./thread";
import type { PendingRequest, RequestAnswer, TimelineItem } from "./timeline";
import type { ChatMatch, ChatSearchAnswer } from "./search";
import type {
  DictatedText,
  DictationStarted,
  SpeechAnswer,
  SpeechInstallEnd,
  SpeechInstallEvent,
  SpeechInstallFailureReason,
  SpeechInstallStep,
  SpeechModel,
  SpeechSpeed,
} from "./speech";
import type { Interruption, TurnRecord, TurnStatus } from "./turn";

type Guard<T> = (value: unknown) => value is T;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isString = (value: unknown): value is string => typeof value === "string";
const isStringOrNull = (value: unknown) => value === null || isString(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

function isArrayOf<T>(value: unknown, guard: Guard<T>): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

// A record of every value, so the compiler flags a guard that misses one the schema added.
function isOneOf<T extends string>(known: Record<T, true>): Guard<T> {
  return (value: unknown): value is T => isString(value) && Object.hasOwn(known, value);
}

const isInterruption = isOneOf<Interruption>({
  "server-restarted": true,
  "agent-stopped": true,
});

const isTurnStatus = isOneOf<TurnStatus>({
  running: true,
  waiting: true,
  finished: true,
  stopped: true,
  interrupted: true,
  failed: true,
  refused: true,
  limit: true,
});
const isThreadState = isOneOf<ThreadState>({
  idle: true,
  running: true,
  waiting: true,
  interrupted: true,
  failed: true,
});
const isRequestAnswer = isOneOf<RequestAnswer>({ "allow-once": true, deny: true });
const isAgentStatus = isOneOf<AgentSummary["status"]>({
  ready: true,
  "not-installed": true,
  "too-old": true,
});
const isAdapterState = isOneOf<AgentAdapter["state"]>({
  "not-installed": true,
  installing: true,
  installed: true,
});

function isAgentChoice(value: unknown): value is AgentChoice {
  return (
    isRecord(value) &&
    isString(value.agent) &&
    isStringOrNull(value.model) &&
    isStringOrNull(value.effort) &&
    isStringOrNull(value.mode)
  );
}

function isFileChange(value: unknown): value is FileChange {
  return isRecord(value) && isString(value.path) && isCount(value.added) && isCount(value.removed);
}

function isWaitingMessage(value: unknown): value is WaitingMessage {
  return (
    isRecord(value) &&
    isString(value.key) &&
    isString(value.turnId) &&
    isString(value.text) &&
    isBoolean(value.cut) &&
    (value.files === undefined || isArrayOf(value.files, isNamedFile))
  );
}

export function isThreadHead(value: unknown): value is ThreadHead {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.title) &&
    isString(value.folder) &&
    isStringOrNull(value.path) &&
    isString(value.createdAt) &&
    isString(value.lastActivityAt) &&
    isBoolean(value.archived) &&
    isThreadState(value.state) &&
    isAgentChoice(value.next) &&
    isBoolean(value.riskyModesAllowed) &&
    isArrayOf(value.agents, isString) &&
    isStringOrNull(value.branch) &&
    isCount(value.turns) &&
    (value.waiting === undefined || isArrayOf(value.waiting, isWaitingMessage))
  );
}

export function isTurnRecord(value: unknown): value is TurnRecord {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isStringOrNull(value.parent) &&
    isString(value.agent) &&
    isStringOrNull(value.adapterVersion) &&
    isStringOrNull(value.model) &&
    isStringOrNull(value.effort) &&
    isStringOrNull(value.mode) &&
    isTurnStatus(value.status) &&
    isString(value.startedAt) &&
    isStringOrNull(value.endedAt) &&
    isStringOrNull(value.stopReason) &&
    (value.interruption === undefined || isInterruption(value.interruption)) &&
    (value.context === null ||
      (isRecord(value.context) && isCount(value.context.used) && isCount(value.context.size))) &&
    (value.cost === null ||
      (isRecord(value.cost) &&
        typeof value.cost.amount === "number" &&
        isString(value.cost.currency))) &&
    isStringOrNull(value.checkpointBefore) &&
    isStringOrNull(value.checkpointAfter) &&
    isArrayOf(value.files, isFileChange) &&
    isArrayOf(value.agentFiles, isString) &&
    isStringOrNull(value.editOf) &&
    (value.retryOf === undefined || isString(value.retryOf))
  );
}

/** Each item kind's own fields, past `id`, `turnId` and `kind`. */
function hasItemFields(item: Record<string, unknown>): boolean {
  switch (item.kind) {
    case "message":
      return (
        isString(item.turnId) &&
        isString(item.text) &&
        isString(item.sentAt) &&
        (item.files === undefined || isArrayOf(item.files, isMessageFile))
      );
    case "reply-text":
      return isString(item.text);
    case "step":
      return (
        isString(item.stepKind) &&
        isString(item.title) &&
        isString(item.status) &&
        isString(item.startedAt) &&
        isStringOrNull(item.endedAt)
      );
    case "thinking":
      return isString(item.text) && isString(item.startedAt) && isStringOrNull(item.endedAt);
    case "summary":
      return isCount(item.durationMs) && isCount(item.steps) && isCount(item.failedSteps);
    case "record":
      return isRequestAnswer(item.answer) && isString(item.title) && isBoolean(item.endedTurn);
    case "plan":
      return isArrayOf(
        item.entries,
        (entry): entry is unknown =>
          isRecord(entry) && isString(entry.text) && isString(entry.status),
      );
    case "divider":
      return isString(item.agent);
    case "event":
      return isString(item.text);
    case "notice":
      return isString(item.tone) && isString(item.text);
    case "files":
      return isArrayOf(item.files, isFileChange);
    case "setup":
      return isArrayOf(
        item.steps,
        (step): step is unknown => isRecord(step) && isString(step.title) && isString(step.status),
      );
    default:
      return false;
  }
}

export function isTimelineItem(value: unknown): value is TimelineItem {
  return (
    isRecord(value) && isString(value.id) && isStringOrNull(value.turnId) && hasItemFields(value)
  );
}

export function isPendingRequest(value: unknown): value is PendingRequest {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.turnId) &&
    value.kind === "permission" &&
    isString(value.title) &&
    isStringOrNull(value.text) &&
    isString(value.openedAt)
  );
}

export function isChatsEvent(value: unknown): value is ChatsEvent {
  if (!isRecord(value) || !isString(value.thread) || !isCount(value.seq)) return false;
  switch (value.type) {
    case "thread":
      return isThreadHead(value.head);
    case "turn":
      return isTurnRecord(value.turn);
    case "item":
      return isTimelineItem(value.item);
    case "text":
      return isString(value.itemId) && isString(value.append);
    case "request":
      return isPendingRequest(value.request);
    case "request-closed":
      return (
        isString(value.requestId) && (isRequestAnswer(value.answer) || value.answer === "cancelled")
      );
    case "resync":
      return true;
    default:
      return false;
  }
}

export function isThreadListAnswer(value: unknown): value is ThreadListAnswer {
  return isRecord(value) && isArrayOf(value.threads, isThreadHead);
}

export function isThreadAnswer(value: unknown): value is ThreadAnswer {
  return isRecord(value) && isThreadHead(value.thread);
}

export function isSendMessageAnswer(value: unknown): value is SendMessageAnswer {
  return (
    isRecord(value) && isString(value.key) && isString(value.turnId) && isBoolean(value.queued)
  );
}

export function isNewThreadAnswer(value: unknown): value is NewThreadAnswer {
  return isRecord(value) && isThreadHead(value.thread) && isSendMessageAnswer(value.message);
}

export function isFolderCheckAnswer(value: unknown): value is FolderCheckAnswer {
  return isRecord(value) && isString(value.folder);
}

const stepKinds = new Set([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch-mode",
  "other",
]);
const stepStatuses = new Set([
  "pending",
  "running",
  "finished",
  "failed",
  "stopped",
  "waiting",
  "denied",
]);

export function isStepAnswer(value: unknown): value is StepAnswer {
  if (!isRecord(value) || !isRecord(value.step)) return false;
  const { step } = value;
  return (
    isString(step.id) &&
    isString(step.turnId) &&
    stepKinds.has(String(step.kind)) &&
    isString(step.title) &&
    isStringOrNull(step.request) &&
    isStringOrNull(step.response) &&
    (step.responseCut === null ||
      (isRecord(step.responseCut) && isCount(step.responseCut.bytes))) &&
    Array.isArray(step.locations) &&
    stepStatuses.has(String(step.status)) &&
    isString(step.startedAt) &&
    isStringOrNull(step.endedAt)
  );
}

export function isTimelineWindow(value: unknown): value is TimelineWindow {
  return (
    isRecord(value) &&
    isArrayOf(value.items, isTimelineItem) &&
    isArrayOf(value.turns, isTurnRecord) &&
    isArrayOf(value.requests, isPendingRequest) &&
    isBoolean(value.hasMore) &&
    isCount(value.seq) &&
    isString(value.start)
  );
}

function isChatMatch(value: unknown): value is ChatMatch {
  return (
    isRecord(value) &&
    isString(value.itemId) &&
    isString(value.turnId) &&
    isCount(value.place) &&
    isString(value.text) &&
    isCount(value.start) &&
    isCount(value.length)
  );
}

export function isChatSearchAnswer(value: unknown): value is ChatSearchAnswer {
  return isRecord(value) && isCount(value.total) && isArrayOf(value.matches, isChatMatch);
}

const isAttachmentKind = isOneOf<AttachmentKind>({
  png: true,
  jpeg: true,
  gif: true,
  webp: true,
  pdf: true,
  file: true,
});

export function isAttachment(value: unknown): value is Attachment {
  return isRecord(value) && isString(value.id) && isCount(value.size) && isNamedFile(value);
}

export function isUploadRemoved(value: unknown): value is UploadRemoved {
  return isRecord(value) && typeof value.removed === "boolean";
}

const isDimensions = (value: unknown) =>
  isRecord(value) && isCount(value.width) && isCount(value.height);

function isNamedFile(value: unknown): value is Pick<Attachment, "name" | "kind" | "dimensions"> {
  return (
    isRecord(value) &&
    isString(value.name) &&
    isAttachmentKind(value.kind) &&
    (value.dimensions === undefined || isDimensions(value.dimensions))
  );
}

function isMessageFile(value: unknown): value is MessageFile {
  return isRecord(value) && isCount(value.size) && isStringOrNull(value.path) && isNamedFile(value);
}

export function isWaitingMessageAnswer(value: unknown): value is WaitingMessageAnswer {
  return (
    isRecord(value) &&
    isString(value.text) &&
    (value.files === undefined || isArrayOf(value.files, isAttachment))
  );
}

export function isStopAnswer(value: unknown): value is StopAnswer {
  return isRecord(value) && isStringOrNull(value.turnId);
}

export function isRequestAnswered(value: unknown): value is RequestAnswered {
  return isRecord(value) && isString(value.requestId) && isRequestAnswer(value.answer);
}

function isAgentSummary(value: unknown): value is AgentSummary {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    (value.shortName === undefined || isString(value.shortName)) &&
    isString(value.programName) &&
    isStringOrNull(value.version) &&
    isAgentStatus(value.status) &&
    (value.adapter === null || isAgentAdapter(value.adapter))
  );
}

const isInstallAsker = isOneOf<InstallAsker>({ screen: true, agent: true });

function isAgentAdapter(value: unknown): value is AgentAdapter {
  return (
    isRecord(value) &&
    isAdapterState(value.state) &&
    isStringOrNull(value.version) &&
    isStringOrNull(value.listedVersion) &&
    isStringOrNull(value.installedAt) &&
    (value.askedBy === null || isInstallAsker(value.askedBy))
  );
}

export function isAgentListAnswer(value: unknown): value is AgentListAnswer {
  return isRecord(value) && isArrayOf(value.agents, isAgentSummary);
}

function isAgentEffort(value: unknown): value is AgentEffort {
  return isRecord(value) && isString(value.id) && isString(value.name);
}

function isAgentModel(value: unknown): value is AgentModel {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isStringOrNull(value.description) &&
    (value.efforts === null || isArrayOf(value.efforts, isAgentEffort)) &&
    isStringOrNull(value.defaultEffort)
  );
}

function isAgentMode(value: unknown): value is AgentMode {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isStringOrNull(value.description) &&
    isBoolean(value.risky)
  );
}

function isRecentChoice(value: unknown): value is RecentChoice {
  return (
    isRecord(value) &&
    isString(value.agent) &&
    isStringOrNull(value.model) &&
    isStringOrNull(value.effort)
  );
}

export function isAgentOptionsAnswer(value: unknown): value is AgentOptionsAnswer {
  return (
    isRecord(value) &&
    isStringOrNull(value.model) &&
    isArrayOf(value.models, isAgentModel) &&
    isStringOrNull(value.mode) &&
    isArrayOf(value.modes, isAgentMode) &&
    isArrayOf(value.recent, isRecentChoice)
  );
}

export function isFavoritesAnswer(value: unknown): value is FavoritesAnswer {
  return isRecord(value) && isArrayOf(value.favorites, isRecentChoice);
}

export function isAgentInstallAnswer(value: unknown): value is AgentInstallAnswer {
  return isRecord(value) && isAgentAdapter(value.adapter);
}

const isFailureReason = isOneOf<InstallFailureReason>({
  unreachable: true,
  timeout: true,
  "registry-refused": true,
  "not-listed": true,
  "entry-refused": true,
  "version-missing": true,
  integrity: true,
  "disk-full": true,
  "adapter-invalid": true,
  "start-check": true,
  failed: true,
});

function isInstallStep(value: unknown): value is InstallStep {
  if (!isRecord(value)) return false;
  if (value.kind === "finding-version") return true;
  return (
    (value.kind === "downloading" || value.kind === "starting") &&
    isString(value.version) &&
    isCount(value.bytes)
  );
}

function isInstallEnd(value: unknown): value is InstallEnd {
  if (!isRecord(value)) return false;
  if (value.kind === "installed") return isString(value.version);
  if (value.kind === "failed") return isFailureReason(value.reason);
  return value.kind === "canceled";
}

export function isAgentInstallEvent(value: unknown): value is AgentInstallEvent {
  if (
    !isRecord(value) ||
    !isString(value.agentId) ||
    !isString(value.startedAt) ||
    !isCount(value.elapsedMs) ||
    !isInstallAsker(value.askedBy)
  ) {
    return false;
  }
  if (value.type === "install-step") return isInstallStep(value.step);
  return value.type === "install-ended" && isInstallEnd(value.end);
}

export function isDictationStarted(value: unknown): value is DictationStarted {
  return isRecord(value) && isString(value.id);
}

export function isDictatedText(value: unknown): value is DictatedText {
  return isRecord(value) && isString(value.text) && isString(value.tail);
}

const isSpeechModelState = isOneOf<SpeechModel["state"]>({
  "not-installed": true,
  installing: true,
  installed: true,
});

const isSpeechSpeedKind = isOneOf<SpeechSpeed["kind"]>({ live: true, pauses: true, slow: true });

const isSpeechSpeed = (value: unknown): value is SpeechSpeed =>
  isRecord(value) && isSpeechSpeedKind(value.kind) && isCount(value.sentenceMs);

export function isSpeechAnswer(value: unknown): value is SpeechAnswer {
  return (
    isRecord(value) &&
    isBoolean(value.supported) &&
    isStringOrNull(value.inUse) &&
    isArrayOf(
      value.models,
      (model): model is SpeechModel =>
        isRecord(model) &&
        isString(model.id) &&
        isString(model.name) &&
        isString(model.shortName) &&
        isString(model.maker) &&
        isString(model.license) &&
        isStringOrNull(model.credit) &&
        isCount(model.downloadBytes) &&
        (model.installedBytes === null || isCount(model.installedBytes)) &&
        isCount(model.memoryBytes) &&
        (model.wordErrorRate === null || typeof model.wordErrorRate === "number") &&
        (model.speed === null || isSpeechSpeed(model.speed)) &&
        isArrayOf(model.languages, isString) &&
        isSpeechModelState(model.state),
    )
  );
}

const isSpeechFailureReason = isOneOf<SpeechInstallFailureReason>({
  unreachable: true,
  timeout: true,
  integrity: true,
  "disk-full": true,
  failed: true,
});

const isSpeechInstallEnd = (value: unknown): value is SpeechInstallEnd =>
  isRecord(value) &&
  (value.kind === "installed" ||
    value.kind === "canceled" ||
    (value.kind === "failed" && isSpeechFailureReason(value.reason)));

const isSpeechInstallStep = (value: unknown): value is SpeechInstallStep =>
  isRecord(value) &&
  value.kind === "downloading" &&
  isCount(value.bytes) &&
  isCount(value.totalBytes);

export function isSpeechInstallEvent(value: unknown): value is SpeechInstallEvent {
  if (!isRecord(value) || !isString(value.modelId)) return false;
  if (value.type === "removed" || value.type === "in-use") return true;
  if (!isString(value.startedAt) || !isCount(value.elapsedMs)) return false;
  if (value.type === "install-step") return isSpeechInstallStep(value.step);
  return value.type === "install-ended" && isSpeechInstallEnd(value.end);
}

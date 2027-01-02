import type {
  ApiErrorBody,
  AudioDetails,
  EnsuredItemId,
  InsideTrashed,
  ItemDetails,
  ItemFactsByPath,
  ItemListing,
  ItemsById,
  DeletePreview,
  ItemSummary,
  NameSearchResult,
  NestChangeEvent,
  NestSummary,
  PageDocument,
  PageDocumentUnchanged,
  PageRestoreAnswer,
  PageSaveAnswer,
  PageTitleAnswer,
  PageGroup,
  ProjectList,
  TextRead,
  TrashedMark,
  TrashListItem,
  UndoAnswer,
  UndoItemPlace,
  UndoPlaces,
  UploadClash,
  UploadFailedItem,
  UploadIncomplete,
  UploadedItem,
  UploadResult,
  VideoCaptions,
} from "@nido/core/content-contract";
import type { HomeAnswer } from "@nido/core/daemon-contract";
import type {
  MovePreview,
  MovePreviewConflict,
  TransferProgressReport,
  UnfinishedTransfers,
  UnreadableTransfer,
} from "@nido/core/move-review";
import {
  TRASH_RETENTION_UNITS,
  TRASH_RETENTION_VALUES,
  type TrashRetention,
} from "@nido/core/setting-choices";
import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { isRecord } from "@nido/ui";

// The API is local and trusted: these reject answers of the wrong shape, checking deeply only the
// fields the Web app reads.

export type Guard<T> = (value: unknown) => value is T;

export const isString = (value: unknown): value is string => typeof value === "string";
const isStringOrNull = (value: unknown) => value === null || isString(value);
const isNumber = (value: unknown): value is number => typeof value === "number";

function isArrayOf<T>(value: unknown, guard: Guard<T>): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return (
    isRecord(value) &&
    isRecord(value.error) &&
    isString(value.error.code) &&
    (value.error.message === undefined || isString(value.error.message))
  );
}

export function isSettingsSnapshot(value: unknown): value is SettingsSnapshot {
  return (
    isRecord(value) &&
    (value.status === "missing" || value.status === "ok" || value.status === "invalid") &&
    isRecord(value.values) &&
    isRecord(value.sources) &&
    Array.isArray(value.issues)
  );
}

export function isHomeAnswer(value: unknown): value is HomeAnswer {
  return (
    isRecord(value) &&
    (value.devBuild === null ||
      (isRecord(value.devBuild) &&
        isString(value.devBuild.checkout) &&
        isString(value.devBuild.homePath))) &&
    isRecord(value.monitor)
  );
}

export function isNestSummary(value: unknown): value is NestSummary {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.slug) &&
    isString(value.displayName) &&
    isString(value.rootPath) &&
    (value.status === "ok" || value.status === "invalid")
  );
}

export function isNestList(value: unknown): value is { nests: NestSummary[] } {
  return isRecord(value) && isArrayOf(value.nests, isNestSummary);
}

export function isItemSummary(value: unknown): value is ItemSummary {
  return (
    isRecord(value) &&
    isString(value.kind) &&
    isString(value.name) &&
    isString(value.path) &&
    isStringOrNull(value.id) &&
    isString(value.modifiedAt) &&
    isArrayOf(value.modes, isString) &&
    isStringOrNull(value.preview) &&
    typeof value.canContain === "boolean" &&
    isRecord(value.hidden) &&
    Array.isArray(value.issues)
  );
}

export function isItemListing(value: unknown): value is ItemListing {
  return (
    isRecord(value) &&
    isItemSummary(value.parent) &&
    isArrayOf(value.items, isItemSummary) &&
    isNumber(value.hiddenCount) &&
    isString(value.revision)
  );
}

export function isItemDetails(value: unknown): value is ItemDetails {
  return (
    isRecord(value) &&
    isString(value.nestId) &&
    isItemSummary(value.summary) &&
    isArrayOf(value.ancestorPaths, isString)
  );
}

export function isItemsById(value: unknown): value is ItemsById {
  return (
    isRecord(value) &&
    isRecord(value.items) &&
    Object.values(value.items).every(
      (item) => item === null || (isRecord(item) && isString(item.seen) && isItemDetails(item)),
    ) &&
    (value.unreadable === undefined ||
      (Array.isArray(value.unreadable) && value.unreadable.every(isString)))
  );
}

/** `POST /items/facts`. */
export function isItemFactsByPath(value: unknown): value is ItemFactsByPath {
  return (
    isRecord(value) &&
    isRecord(value.items) &&
    Object.values(value.items).every(
      (facts) =>
        facts === null ||
        (isRecord(facts) &&
          (facts.missing === true ||
            (isItemSummary(facts.summary) &&
              (facts.itemCount === undefined || isNumber(facts.itemCount))))),
    )
  );
}

export function isPageTitleAnswer(value: unknown): value is PageTitleAnswer {
  return (
    isRecord(value) &&
    isString(value.path) &&
    typeof value.moved === "boolean" &&
    isString(value.changeId)
  );
}

/** Check that `POST /items/create` returned the new item's Nest-relative path. */
export function isCreatedItem(value: unknown): value is { path: string } {
  return isRecord(value) && isString(value.path);
}

export function isEnsuredItemId(value: unknown): value is EnsuredItemId {
  return isRecord(value) && isString(value.id) && typeof value.created === "boolean";
}

export function isTextRead(value: unknown): value is TextRead {
  if (!isRecord(value) || !isNumber(value.size)) return false;
  switch (value.kind) {
    case "text":
      return isString(value.text) && isString(value.revision);
    case "large":
    case "too-large":
      return isRecord(value.limits);
    case "binary":
      return true;
    default:
      return false;
  }
}

const isNumberOrNull = (value: unknown) => value === null || typeof value === "number";

export function isAudioDetails(value: unknown): value is AudioDetails {
  return (
    isRecord(value) &&
    isStringOrNull(value.title) &&
    isStringOrNull(value.artist) &&
    isStringOrNull(value.album) &&
    isNumberOrNull(value.durationSeconds) &&
    (value.cover === null || (isRecord(value.cover) && isString(value.cover.mediaType)))
  );
}

export function isVideoCaptions(value: unknown): value is VideoCaptions {
  return isRecord(value) && isStringOrNull(value.path);
}

export function isNestChangeEvent(value: unknown): value is NestChangeEvent {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case "folder-changed":
      return isString(value.path);
    case "item-changed":
    case "deleted":
      return isString(value.path) && isStringOrNull(value.id);
    case "moved":
      return isString(value.id) && isString(value.fromPath) && isString(value.path);
    case "catalog-changed":
    case "trash-changed":
    case "reset":
      return true;
    default:
      return false;
  }
}

export function isProjectList(value: unknown): value is ProjectList {
  return (
    isRecord(value) &&
    isArrayOf(value.items, isItemSummary) &&
    isArrayOf(value.hidden, isItemSummary)
  );
}

function isPageGroup(value: unknown): value is PageGroup {
  return (
    isRecord(value) &&
    isString(value.groupPath) &&
    isString(value.groupName) &&
    isArrayOf(value.pages, isItemSummary)
  );
}

export function isPageGroups(value: unknown): value is { groups: PageGroup[] } {
  return isRecord(value) && isArrayOf(value.groups, isPageGroup);
}

export function isNameSearchResult(value: unknown): value is NameSearchResult {
  return (
    isRecord(value) && isArrayOf(value.items, isItemSummary) && typeof value.truncated === "boolean"
  );
}

/**
 * Leaves the blocks unchecked, past being a list; checks the metadata Page mode reads, and the
 * file's text that a save starts from.
 */
export function isPageDocument(value: unknown): value is PageDocument {
  return (
    isRecord(value) &&
    value.schema === "nido.page-document.v1" &&
    isString(value.revision) &&
    isString(value.text) &&
    typeof value.bom === "boolean" &&
    typeof value.writable === "boolean" &&
    Array.isArray(value.blocks) &&
    isRecord(value.metadata) &&
    Array.isArray(value.metadata.issues)
  );
}

/** A Page document read that named a revision the file still has. */
export function isPageDocumentUnchanged(value: unknown): value is PageDocumentUnchanged {
  return (
    isRecord(value) &&
    value.schema === "nido.page-document.v1" &&
    value.unchanged === true &&
    isString(value.revision)
  );
}

/** A Page document read that named a revision: the document, or "unchanged". */
export function isPageDocumentRead(value: unknown): value is PageDocument | PageDocumentUnchanged {
  return isPageDocumentUnchanged(value) || isPageDocument(value);
}

const isTextChange = (value: unknown) =>
  isRecord(value) &&
  typeof value.from === "number" &&
  typeof value.to === "number" &&
  isString(value.text);

const isRetakeStretch = (value: unknown) =>
  isRecord(value) &&
  (value.parent === null || isString(value.parent)) &&
  typeof value.from === "number" &&
  typeof value.to === "number" &&
  typeof value.sent === "number";

// Older servers omit `own`. A merge needs a document only for blocks Core parsed differently.
const isOwnEdits = (value: unknown) =>
  isRecord(value) &&
  isString(value.revision) &&
  isTextChange(value.change) &&
  Array.isArray(value.retake) &&
  value.retake.every(isRetakeStretch) &&
  (value.document === undefined || isPageDocument(value.document));

/**
 * A save's answer: each status Core sends, with what the editor reads from it. A refusal's edits
 * and the merge report past `fromOutside` aren't read yet, so they're left unchecked.
 */
export function isPageSaveAnswer(value: unknown): value is PageSaveAnswer {
  if (!isRecord(value)) return false;
  switch (value.status) {
    case "saved":
      return (
        isString(value.nestId) &&
        isString(value.path) &&
        isString(value.revision) &&
        isTextChange(value.change) &&
        Array.isArray(value.retake) &&
        value.retake.every(isRetakeStretch) &&
        isRecord(value.report) &&
        typeof value.report.fromOutside === "boolean" &&
        (value.own === undefined || isOwnEdits(value.own))
      );
    case "refused":
      return Array.isArray(value.refused);
    case "send-start-text":
    case "start-text-mismatch":
    case "changed-again":
    case "read-only":
    case "not-permitted":
    case "not-found":
      return true;
    default:
      return false;
  }
}

/** The answer to a Page's restore: restored, every "(restored)" name taken, or a save's answer. */
export function isPageRestoreAnswer(value: unknown): value is PageRestoreAnswer {
  if (!isRecord(value)) return false;
  switch (value.status) {
    case "restored":
      return (
        isString(value.nestId) &&
        isString(value.path) &&
        typeof value.beside === "boolean" &&
        isString(value.revision) &&
        isTextChange(value.change) &&
        Array.isArray(value.retake) &&
        value.retake.every(isRetakeStretch)
      );
    case "names-taken":
      return true;
    case "not-found":
      return false;
    default: {
      const { restored } = value;
      return (
        isPageSaveAnswer(value) &&
        (restored === undefined ||
          (isRecord(restored) && isString(restored.path) && typeof restored.beside === "boolean"))
      );
    }
  }
}

/** A move's preview or run, started: its ID, to read it by. */
export function isMoveStarted(value: unknown): value is { id: string } {
  return isRecord(value) && isString(value.id);
}

function isMoveConflict(value: unknown): value is MovePreviewConflict {
  return (
    isRecord(value) &&
    isString(value.code) &&
    isString(value.message) &&
    isString(value.path) &&
    (value.reason === undefined || isString(value.reason))
  );
}

function isTransferProgress(value: unknown): value is TransferProgressReport {
  return (
    isRecord(value) &&
    isString(value.stage) &&
    isRecord(value.entries) &&
    isNumber(value.entries.total) &&
    isNumber(value.entries.copied) &&
    isNumber(value.entries.removed) &&
    isRecord(value.linkFiles) &&
    isNumber(value.linkFiles.total) &&
    isNumber(value.linkFiles.done)
  );
}

/** Checks each state's own fields as far as the Web reads them. */
export function isMovePreview(value: unknown): value is MovePreview {
  if (!isRecord(value) || !isString(value.id) || !isString(value.from) || !isString(value.to)) {
    return false;
  }
  // A Replace's item in the trash, on a run that's complete, blocked or stopped.
  const replaced = value.replaced === undefined || isTrashedItem(value.replaced);
  switch (value.state) {
    case "planning":
    case "ready":
      return true;
    case "complete":
      return replaced;
    case "blocked":
      return isArrayOf(value.conflicts, isMoveConflict) && replaced;
    case "failed":
      return isRecord(value.error) && isString(value.error.code);
    case "running":
      return value.progress === null || isTransferProgress(value.progress);
    case "interrupted":
      return (
        (value.recovery === "rolled-back" || value.recovery === "required") &&
        isString(value.message) &&
        replaced
      );
    default:
      return false;
  }
}

function isUnfinishedTransfer(value: unknown): value is UnfinishedTransfers["transfers"][number] {
  return (
    isRecord(value) &&
    isString(value.id) &&
    (value.operation === "move" || value.operation === "copy") &&
    isString(value.sourcePath) &&
    isString(value.targetPath) &&
    (value.recovery === "roll-back" || value.recovery === "finish") &&
    typeof value.running === "boolean" &&
    (value.progress === undefined ||
      value.progress === null ||
      isTransferProgress(value.progress)) &&
    (value.error === undefined || (isRecord(value.error) && isString(value.error.code)))
  );
}

function isUnreadableTransfer(value: unknown): value is UnreadableTransfer {
  return isRecord(value) && isString(value.id) && isString(value.path) && isString(value.message);
}

const isKeptFiles = (value: unknown): value is NonNullable<UnfinishedTransfers["kept"]>[number] =>
  isRecord(value) && isString(value.id) && isArrayOf(value.paths, isString);

/** The Nest's unfinished moves and copies, and the records it couldn't read. */
export function isUnfinishedTransfers(value: unknown): value is UnfinishedTransfers {
  return (
    isRecord(value) &&
    isArrayOf(value.transfers, isUnfinishedTransfer) &&
    isArrayOf(value.unreadable, isUnreadableTransfer) &&
    (value.kept === undefined || isArrayOf(value.kept, isKeptFiles))
  );
}

const isUploadedItem = (value: unknown): value is UploadedItem =>
  isRecord(value) && isString(value.name) && isString(value.path) && isString(value.outcome);

const isUploadFailedItem = (value: unknown): value is UploadFailedItem =>
  isRecord(value) &&
  isString(value.name) &&
  isString(value.reason) &&
  (value.path === undefined || isString(value.path));

const isUploadClash = (value: unknown): value is UploadClash =>
  isRecord(value) &&
  isString(value.name) &&
  (value.existing === "file" || value.existing === "folder") &&
  isString(value.keepBothName);

export function isUploadResult(value: unknown): value is UploadResult {
  return (
    isRecord(value) &&
    isArrayOf(value.items, isUploadedItem) &&
    (value.changeId === null || isString(value.changeId)) &&
    isArrayOf(value.replaced, isString)
  );
}

export function isUploadClashes(value: unknown): value is { clashes: UploadClash[] } {
  return isRecord(value) && isArrayOf(value.clashes, isUploadClash);
}

/** The `upload` details of an `upload-incomplete` error. */
export function isUploadIncomplete(value: unknown): value is UploadIncomplete {
  return (
    isRecord(value) &&
    isArrayOf(value.items, isUploadedItem) &&
    isArrayOf(value.failed, isUploadFailedItem) &&
    (value.changeId === undefined || isString(value.changeId))
  );
}

const ITEM_KINDS: readonly unknown[] = [
  "page",
  "container",
  "file",
  "reference",
  "symlink",
  "invalid-reference",
  "unsupported",
] satisfies readonly ItemSummary["kind"][];

function isTrashListItem(value: unknown): value is TrashListItem {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isStringOrNull(value.path) &&
    ITEM_KINDS.includes(value.kind) &&
    isStringOrNull(value.role) &&
    isStringOrNull(value.trashedAt) &&
    isStringOrNull(value.expiresAt) &&
    isNumberOrNull(value.size) &&
    typeof value.damaged === "boolean"
  );
}

/** A time in trash: a named one, or a whole amount of a unit. */
function isTrashRetention(value: unknown): value is TrashRetention {
  if (TRASH_RETENTION_VALUES.some((name) => name === value)) return true;
  return (
    isRecord(value) &&
    typeof value.amount === "number" &&
    TRASH_RETENTION_UNITS.some((unit) => unit === value.unit)
  );
}

/** `GET /trash`: the Nest's trash, newest first, damaged entries last, and the time in trash. */
export type TrashList = { nestId: string; retention: TrashRetention; entries: TrashListItem[] };

export function isTrashList(value: unknown): value is TrashList {
  return (
    isRecord(value) &&
    isString(value.nestId) &&
    isTrashRetention(value.retention) &&
    isArrayOf(value.entries, isTrashListItem)
  );
}

/** A trash entry as the Web uses it: its ID, and the item's name, place and kind. */
export type TrashedItem = Pick<TrashListItem, "id" | "name" | "kind"> & { path: string };

function isTrashedItem(value: unknown): value is TrashedItem {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.path) &&
    ITEM_KINDS.includes(value.kind)
  );
}

/** `POST /trash`: the entry the item went to. */
export type Trashed = { entry: TrashedItem };

export function isTrashed(value: unknown): value is Trashed {
  return isRecord(value) && value.status === "trashed" && isTrashedItem(value.entry);
}

/**
 * A restore's answer: where the item is now, whether it came back beside a taken name, and with
 * "Replace", the entry of the item that was in its place and is now in the trash.
 */
export type TrashRestored = {
  path: string;
  beside: boolean;
  replaced: TrashedItem | null;
  /** Use the restore’s change ID to undo it. It’s `null` if the API couldn’t save the record. */
  changeId: string | null;
};

export function isTrashRestored(value: unknown): value is TrashRestored {
  return (
    isRecord(value) &&
    value.status === "restored" &&
    isString(value.path) &&
    typeof value.beside === "boolean" &&
    (value.replaced === null || isTrashedItem(value.replaced)) &&
    isStringOrNull(value.changeId)
  );
}

const isUndoItemPlace = (value: unknown): value is UndoItemPlace =>
  isRecord(value) && (value.in === "trash" || (value.in === "nest" && isString(value.path)));

/** Check the location data returned when an undo stops partway or its result is missing. */
export function isUndoPlaces(value: unknown): value is UndoPlaces {
  return (
    isRecord(value) &&
    (value.item === null || isUndoItemPlace(value.item)) &&
    (value.leftover === undefined || isString(value.leftover)) &&
    (value.replaced === undefined || value.replaced === null || isUndoItemPlace(value.replaced))
  );
}

/** Checks the fields the Web app uses. It skips the individual undo steps. */
export function isUndoAnswer(value: unknown): value is UndoAnswer {
  if (!isRecord(value) || !isString(value.id)) return false;
  switch (value.state) {
    case "running":
      return isStringOrNull(value.moveId);
    case "complete":
      return true;
    case "failed":
      return (
        isRecord(value.error) &&
        isString(value.error.code) &&
        (value.error.cause === undefined || isString(value.error.cause)) &&
        (value.error.damagedFile === undefined || isString(value.error.damagedFile)) &&
        (value.places === undefined || isUndoPlaces(value.places))
      );
    default:
      return false;
  }
}

function isTrashedMark(value: unknown): value is TrashedMark {
  return (
    isRecord(value) &&
    isString(value.entryId) &&
    isStringOrNull(value.path) &&
    isStringOrNull(value.trashedAt) &&
    isStringOrNull(value.expiresAt)
  );
}

function isInsideTrashed(value: unknown): value is InsideTrashed {
  return isRecord(value) && isString(value.entryId) && isString(value.path);
}

/**
 * What a 404 for an item says the trash holds: the item itself (`trash`), or a folder it was in
 * (`insideTrashed`); null when it says neither, as an older API's answer doesn't.
 */
export function trashedIn(
  details: ApiErrorBody["error"] | null,
): { trash: TrashedMark } | { insideTrashed: InsideTrashed } | null {
  if (isTrashedMark(details?.trash)) return { trash: details.trash };
  if (isInsideTrashed(details?.insideTrashed)) return { insideTrashed: details.insideTrashed };
  return null;
}

/** `GET /items/delete-preview` and `GET /trash/:entryId/delete-preview`. */
export function isDeletePreview(value: unknown): value is DeletePreview {
  return (
    isRecord(value) &&
    isStringOrNull(value.path) &&
    isString(value.name) &&
    ITEM_KINDS.includes(value.kind) &&
    isNumberOrNull(value.items) &&
    (value.versionHistory === null ||
      value.versionHistory === "kept" ||
      value.versionHistory === "deleted-too")
  );
}

/** `POST /items/delete` and `DELETE /trash/:entryId`: the deleted item's path. */
export type Deleted = { path: string };

export function isDeleted(value: unknown): value is Deleted {
  return isRecord(value) && value.status === "deleted" && isString(value.path);
}

/** `DELETE /trash`: how many entries went. */
export type TrashEmptied = { deleted: number };

export function isTrashEmptied(value: unknown): value is TrashEmptied {
  return isRecord(value) && value.status === "emptied" && typeof value.deleted === "number";
}

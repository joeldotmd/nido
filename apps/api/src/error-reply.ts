import {
  CollectionRunError,
  ContentInspectError,
  ContentReadError,
  CreateItemError,
  FileBytesError,
  ItemIdentityError,
  PageRenameError,
  ProtectedContentPathError,
  SettingsError,
  TrashError,
  UndoError,
  UploadError,
  UploadIncompleteError,
  type ApiErrorBody,
  type CollectionRunErrorCode,
  type CreateItemErrorCode,
  type PageRenameErrorCode,
  type TrashErrorCode,
  type UndoErrorCode,
} from "@nido/core";
import { MovePathsChangedError } from "./path-changes.js";
import { PathLogError } from "./path-log.js";

export type ErrorReply = {
  status: number;
  body: ApiErrorBody;
};

const invalidRequest: ErrorReply = {
  status: 400,
  body: { error: { code: "invalid-request", message: "Invalid request." } },
};

const itemIdentityStatus = {
  "not-identifiable": 400,
  "item-changed": 409,
  "catalog-busy": 503,
  "old-id-records": 409,
};

const trashStatus = {
  "not-found": 404,
  "nest-top": 400,
  busy: 409,
  "other-drive": 409,
  "trash-damaged": 409,
  "no-nido-folder": 409,
  "not-in-trash": 404,
  "name-taken": 409,
  "no-free-name": 409,
  "not-confirmed": 400,
  "not-permitted": 403,
  failed: 500,
  "inside-trashed-folder": 409,
} satisfies Record<TrashErrorCode, number>;

const undoStatus = {
  "not-found": 404,
  deleted: 409,
  changed: 409,
  "not-in-trash": 409,
  "other-nest": 409,
  unfinished: 409,
  "too-old": 409,
  refused: 409,
  incomplete: 500,
} satisfies Record<UndoErrorCode, number>;

const createStatus = {
  "invalid-name": 400,
  "name-taken": 409,
  "folder-not-found": 400,
  "not-permitted": 403,
  failed: 500,
} satisfies Record<CreateItemErrorCode, number>;

const collectionRunStatus = {
  "not-a-page": 400,
  "unknown-view": 404,
  "invalid-option": 400,
} satisfies Record<CollectionRunErrorCode, number>;

const renameStatus = {
  "not-found": 404,
  "not-a-page": 400,
  "no-title": 400,
  "empty-title": 400,
  "no-name": 400,
  "reserved-name": 400,
  "name-taken": 409,
  "cant-edit": 409,
  "move-failed": 500,
} satisfies Record<PageRenameErrorCode, number>;

// Fastify marks its own request errors (malformed JSON, unsupported content type) with a 4xx
// `statusCode`.
function clientErrorStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const statusCode: unknown = Reflect.get(error, "statusCode");
  return typeof statusCode === "number" && statusCode >= 400 && statusCode < 500
    ? statusCode
    : null;
}

/** Adds error details to the response body without changing the HTTP status. */
function withDetail(reply: ErrorReply, detail: Partial<ApiErrorBody["error"]> = {}): ErrorReply {
  return { ...reply, body: { error: { ...reply.body.error, ...detail } } };
}

/** The status and body every route answers for an error it throws. */
export function errorReply(error: unknown): ErrorReply {
  const reply = (status: number, code: string, message: string): ErrorReply => ({
    status,
    body: { error: { code, message } },
  });
  if (error instanceof ContentInspectError) {
    return withDetail(
      reply(error.code === "not-found" ? 404 : 400, error.code, error.message),
      error.refusal && { refusal: error.refusal },
    );
  }
  if (error instanceof ContentReadError) return reply(400, error.code, error.message);
  // Return 409 so the client can request fresh paths before trying again.
  if (error instanceof PathLogError) return reply(409, error.code, error.message);
  if (error instanceof MovePathsChangedError) return reply(409, error.code, error.message);
  // Nido never writes in `.nido` or `.git`.
  if (error instanceof ProtectedContentPathError) {
    const { folder, path } = error;
    return withDetail(reply(403, "protected", error.message), { protectedPath: { folder, path } });
  }
  if (error instanceof FileBytesError) return reply(416, error.code, error.message);
  if (error instanceof ItemIdentityError) {
    return reply(itemIdentityStatus[error.code], error.code, error.message);
  }
  if (error instanceof UploadError) {
    if (error.code !== "upload-clash") {
      return withDetail(
        reply(400, error.code, error.message),
        error.refusal && { uploadRefusal: error.refusal },
      );
    }
    const clash = reply(409, error.code, error.message);
    return { ...clash, body: { error: { ...clash.body.error, clashes: error.clashes } } };
  }
  if (error instanceof CreateItemError) {
    const created = reply(createStatus[error.code], error.code, error.message);
    if (error.existing === undefined) return created;
    return { ...created, body: { error: { ...created.body.error, existing: error.existing } } };
  }
  if (error instanceof PageRenameError) {
    return withDetail(
      reply(renameStatus[error.code], error.code, error.message),
      error.folderName === undefined ? undefined : { folderName: error.folderName },
    );
  }
  if (error instanceof UploadIncompleteError) {
    const { items, failed, changeId } = error;
    const upload = { items, failed, ...(changeId !== null && { changeId }) };
    return {
      status: 500,
      body: { error: { code: error.code, message: error.message, upload } },
    };
  }
  if (error instanceof TrashError) {
    return withDetail(reply(trashStatus[error.code], error.code, error.message), {
      ...(error.refusal && { refusal: error.refusal }),
      ...(error.replaced !== null && { replaced: true }),
    });
  }
  if (error instanceof UndoError) return reply(undoStatus[error.code], error.code, error.message);
  if (error instanceof CollectionRunError) {
    return reply(collectionRunStatus[error.code], error.code, error.message);
  }
  if (error instanceof SettingsError) {
    return reply(error.code === "invalid-edit" ? 400 : 409, error.code, error.message);
  }
  if (typeof error === "object" && error !== null && Reflect.get(error, "validation")) {
    return invalidRequest;
  }
  const clientStatus = clientErrorStatus(error);
  if (clientStatus !== null) return { ...invalidRequest, status: clientStatus };
  return { status: 500, body: { error: { code: "internal-error" } } };
}

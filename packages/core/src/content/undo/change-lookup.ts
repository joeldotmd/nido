import { join, posix } from "node:path";
import type { z } from "zod";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { isValidUuidv7 } from "../../utils/id.js";
import {
  BLOCK_MOVE_RECORDS_RELATIVE_DIR,
  BlockMoveRecordSchema,
} from "../block-move/block-move-record.js";
import { DELETE_RECORDS_RELATIVE_DIR } from "../delete-record.js";
import { RESTORE_RECORDS_RELATIVE_DIR, RestoreRecordSchema } from "../trash-restore-record.js";
import { TRASH_AUDIT_RELATIVE_DIR } from "../trash-state.js";
import { DeleteRecordSchema, TrashAuditRecordSchema } from "../trash-types.js";
import { auditRelativePath } from "../transfer-state.js";
import {
  TransferAuditRecordSchema,
  TransferSourceRecordSchema,
  type TransferSourceRecord,
} from "../transfer-types.js";
import { RETITLE_RECORDS_RELATIVE_DIR, RetitleRecordSchema } from "../page-retitle.js";
import { UPLOAD_RECORDS_RELATIVE_DIR, UploadRecordSchema } from "../upload-record.js";
import { UndoRecordSchema } from "./undo-types.js";

export const UNDO_RECORDS_RELATIVE_DIR = posix.join(".nido", "audit", "undos");

/**
 * A change found by its ID, with its record: a transfer (a move, which a rename is too, or a
 * copy), a move to trash, a restore, an upload that replaced something, an undo, a delete, a change
 * to a page's title, or a move of blocks.
 */
export type Change =
  | { kind: "transfer"; record: z.infer<typeof TransferAuditRecordSchema> }
  | { kind: "trash"; record: z.infer<typeof TrashAuditRecordSchema> }
  | { kind: "restore"; record: z.infer<typeof RestoreRecordSchema> }
  | { kind: "upload"; record: z.infer<typeof UploadRecordSchema> }
  | { kind: "undo"; record: z.infer<typeof UndoRecordSchema> }
  | { kind: "delete"; record: z.infer<typeof DeleteRecordSchema> }
  | { kind: "retitle"; record: z.infer<typeof RetitleRecordSchema> }
  | { kind: "block-move"; record: z.infer<typeof BlockMoveRecordSchema> };

export type ChangeKind = Change["kind"];

/**
 * The source record points to the target Nest. Only the target's `transfer` record has the digests
 * needed to verify the item before undo.
 */
export type MovedOut = { kind: "moved-out"; record: TransferSourceRecord };

/** Where each kind's record is, by the change's ID. */
const RECORD_PATHS: { [K in ChangeKind]: (id: string) => string } = {
  transfer: auditRelativePath,
  trash: (id) => posix.join(TRASH_AUDIT_RELATIVE_DIR, `${id}.json`),
  restore: (id) => posix.join(RESTORE_RECORDS_RELATIVE_DIR, `${id}.json`),
  upload: (id) => posix.join(UPLOAD_RECORDS_RELATIVE_DIR, `${id}.json`),
  undo: (id) => posix.join(UNDO_RECORDS_RELATIVE_DIR, `${id}.json`),
  delete: (id) => posix.join(DELETE_RECORDS_RELATIVE_DIR, `${id}.json`),
  retitle: (id) => posix.join(RETITLE_RECORDS_RELATIVE_DIR, `${id}.json`),
  "block-move": (id) => posix.join(BLOCK_MOVE_RECORDS_RELATIVE_DIR, `${id}.json`),
};

const KINDS: ChangeKind[] = [
  "transfer",
  "trash",
  "restore",
  "upload",
  "undo",
  "delete",
  "retitle",
  "block-move",
];

function parsed<K extends ChangeKind | "moved-out", T>(
  kind: K,
  schema: z.ZodType<T>,
  json: unknown,
): { kind: K; record: T } | null {
  const result = schema.safeParse(json);
  return result.success ? { kind, record: result.data } : null;
}

/** The record read as its kind's, or null when it isn't one. */
function parseChange(kind: ChangeKind, json: unknown): Change | MovedOut | null {
  switch (kind) {
    case "transfer":
      return (
        parsed(kind, TransferAuditRecordSchema, json) ??
        parsed("moved-out", TransferSourceRecordSchema, json)
      );
    case "trash":
      return parsed(kind, TrashAuditRecordSchema, json);
    case "restore":
      return parsed(kind, RestoreRecordSchema, json);
    case "upload":
      return parsed(kind, UploadRecordSchema, json);
    case "undo":
      return parsed(kind, UndoRecordSchema, json);
    case "delete":
      return parsed(kind, DeleteRecordSchema, json);
    case "retitle":
      return parsed(kind, RetitleRecordSchema, json);
    case "block-move":
      return parsed(kind, BlockMoveRecordSchema, json);
  }
}

/**
 * The change in the Nest with this ID, from its record, or null when none has it. IDs are UUIDv7s,
 * so a record's name never leaves its folder. A record that's a symlink, or that can't be parsed,
 * counts as none.
 */
export async function findChange(nestRoot: string, id: string): Promise<Change | MovedOut | null> {
  if (!isValidUuidv7(id)) return null;
  for (const kind of KINDS) {
    let text: string;
    try {
      text = await readRegularFile(join(nestRoot, ...RECORD_PATHS[kind](id).split("/")));
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes(fileErrorCode(error) ?? "")) continue;
      return null;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return null;
    }
    const change = parseChange(kind, json);
    return change && change.record.id === id ? change : null;
  }
  return null;
}

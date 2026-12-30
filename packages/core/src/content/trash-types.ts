import { RecordedSenderSchema } from "./change-sender.js";
import { z } from "zod";
import { isValidUuidv7 } from "../utils/id.js";
import { ItemIdentityKindSchema } from "./catalog-types.js";
import type { DeletePreview, ItemKind, ItemRole, TrashRefusal } from "./content-contract.js";
import { ChangeRunnerSchema, TransferAuthoritySchema } from "./transfer-types.js";

const IdSchema = z.string().refine(isValidUuidv7, "Expected UUIDv7");
const ItemKindSchema = z.enum([
  "page",
  "container",
  "file",
  "reference",
  "symlink",
  "invalid-reference",
  "unsupported",
] as const satisfies readonly ItemKind[]);

/** The record of one trashed item, `.nido/trash/<entry id>/entry.json`. */
export const TrashEntrySchema = z.object({
  schema: z.literal("nido.trash-entry.v1"),
  /** The same as the entry folder's name. */
  id: IdSchema,
  /** Where the item was, Nest-relative, with `/`. */
  path: z.string().min(1),
  name: z.string().min(1),
  /** The item's kind as `findItemByPath` gives it. */
  kind: ItemKindSchema,
  /** The Page's role; `project` marks a Project. */
  role: z
    .enum(["project", "area", "resource", "work-item"] as const satisfies readonly ItemRole[])
    .nullable(),
  /** The chat it is, when Chats trashed one. */
  chat: z.object({ id: z.string().min(1), title: z.string() }).nullable(),
  trashedAt: z.string().datetime(),
  authority: TransferAuthoritySchema,
  /** Every ID of the item or of something inside it, with its path when it was trashed. */
  ids: z.array(z.object({ id: IdSchema, kind: ItemIdentityKindSchema, path: z.string().min(1) })),
  /** Bytes: a file's size, or the sum of the files inside a folder. */
  size: z.number().int().nonnegative(),
  /** For a folder, how many files and folders it holds at any depth; null otherwise. */
  items: z.number().int().nonnegative().nullable(),
  /** For a folder, how many Pages are inside (a Project counts too); 0 otherwise. */
  pages: z.number().int().nonnegative(),
  /** For a folder, how many Projects are inside; 0 otherwise. */
  projects: z.number().int().nonnegative(),
});
export type TrashEntry = z.infer<typeof TrashEntrySchema>;

/** What `restoreFromTrash` did. */
export type TrashRestoreResult = {
  entryId: string;
  /** Where the item is now, Nest-relative. */
  path: string;
  /** True when its name was taken and it came back beside the other, as "name (restored)". */
  beside: boolean;
  /** With "replace": the entry of the item that was in its place and is now in the trash. */
  replaced: TrashEntry | null;
};

/**
 * A restore with its own ID, to undo it by: null when its record couldn't be written.
 * `restoreFromTrash` omits the change ID from its result.
 */
export type RecordedTrashRestore = TrashRestoreResult & { changeId: string | null };

/** The audit record of one trashed item, `.nido/audit/trash/<entry id>.json`. Never its content. */
export const TrashAuditRecordSchema = z.object({
  schema: z.literal("nido.trash-audit.v1"),
  id: IdSchema,
  principal: z.literal("local-owner"),
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  path: z.string().min(1),
  kind: ItemKindSchema,
  size: z.number().int().nonnegative(),
  items: z.number().int().nonnegative().nullable(),
  trashedAt: z.string().datetime(),
  /**
   * How the entry ended. A later restore, delete or expiry sets `endedAt`. `interrupted` is
   * written before a delete removes anything, and stays when it stops part of the way.
   */
  outcome: z.enum(["in-trash", "restored", "deleted", "expired", "interrupted"]),
  endedAt: z.string().datetime().nullable(),
  /** Nest-relative, for `restored`. */
  restoredTo: z.string().min(1).nullable(),
  /** Null while in trash, on expiry, or if an older record omits the authority for this step. */
  endedAuthority: TransferAuthoritySchema.nullable().default(null),
  /** The restore or delete request can come from a different sender. */
  endedSender: RecordedSenderSchema,
  /** The replacement can still be running after the old item moves to the trash. */
  runner: ChangeRunnerSchema,
});
export type TrashAuditRecord = z.infer<typeof TrashAuditRecordSchema>;

/**
 * The record of one item deleted from the Nest, `.nido/audit/deletes/<id>.json`. The fact only:
 * never its content, never the names of what a folder held.
 */
export const DeleteRecordSchema = z.object({
  schema: z.literal("nido.delete-record.v1"),
  id: IdSchema,
  principal: z.literal("local-owner"),
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  /** Where the item was, Nest-relative, with `/`. */
  path: z.string().min(1),
  name: z.string().min(1),
  kind: ItemKindSchema,
  /** The item's ID when it had one. */
  itemId: IdSchema.nullable(),
  /** Bytes: a file's size, or the sum of the files inside a folder. */
  size: z.number().int().nonnegative(),
  /** For a folder, how many files and folders it held at any depth; null otherwise. */
  items: z.number().int().nonnegative().nullable(),
  startedAt: z.string().datetime(),
  /** `interrupted` until the item is gone; it stays when the delete stops part of the way. */
  outcome: z.enum(["interrupted", "deleted"]),
  endedAt: z.string().datetime().nullable(),
  runner: ChangeRunnerSchema,
});
export type DeleteRecord = z.infer<typeof DeleteRecordSchema>;

export type { DeletePreview };

/** What `deleteItem` deleted. */
export type DeleteItemResult = {
  /** Nest-relative, with `/`. */
  path: string;
  kind: ItemKind;
  items: number | null;
};

/** What `deleteTrashEntry` deleted. */
export type DeleteTrashEntryResult = {
  entryId: string;
  /** Where the item was, Nest-relative; for a damaged entry, its name. */
  path: string;
  name: string;
  kind: ItemKind;
};

/** What `emptyTrash` did. */
export type EmptyTrashResult = {
  /** Entries deleted by this call. */
  deleted: number;
  /** Why it stopped before the end, or null when it finished. */
  stopped: TrashError | null;
};

/**
 * Why an item didn't go to the trash, come back from it, or get deleted, or the trash couldn't be
 * listed: nothing at the path, the Nest's top folder, a move or upload using it, another drive, a
 * trash folder that's a file or a symlink, no `.nido` folder, nothing in the trash for it, its name
 * taken with no choice, every "(restored)" name taken, a delete asked without a yes, the system
 * refused, another file system error, or a path inside a trashed folder.
 */
export type TrashErrorCode =
  | "not-found"
  | "nest-top"
  | "busy"
  | "other-drive"
  | "trash-damaged"
  | "no-nido-folder"
  | "not-in-trash"
  | "name-taken"
  | "no-free-name"
  | "not-confirmed"
  | "not-permitted"
  | "failed"
  | "inside-trashed-folder";

/** A refused or failed trash action. Its message is the sentence clients show. */
export class TrashError extends Error {
  constructor(
    readonly code: TrashErrorCode,
    message: string,
    /** For `name-taken`: the Nest-relative place whose name is taken. */
    readonly place: string | null = null,
    /** Details clients can use to explain the failure without parsing the message. */
    readonly refusal?: TrashRefusal,
  ) {
    super(message);
    this.name = "TrashError";
  }

  /**
   * The Nest-relative path of the item sent to the trash before a restore with Replace failed, or
   * null if no such path is known.
   */
  replaced: string | null = null;
}

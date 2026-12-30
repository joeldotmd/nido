import { posix } from "node:path";
import { z } from "zod";
import { isValidUuidv7 } from "../../utils/id.js";
import { RecordedSenderSchema, type ChangeSender } from "../change-sender.js";
import type { UndoCause, UndoResult, UndoStep } from "../content-contract.js";
import {
  ChangeRunnerSchema,
  TransferAuthoritySchema,
  type TransferAuthority,
} from "../transfer-types.js";

export type { UndoResult, UndoStep };

/** The undos that haven't finished, one journal each. */
export const UNDO_TRANSACTIONS_RELATIVE_DIR = posix.join(".nido", "transactions", "undos");

const IdSchema = z.string().refine(isValidUuidv7, "Expected UUIDv7");

/**
 * One opposite action an undo plans before it starts: move an item, move one to the trash, restore
 * a trash entry, or put a page's saved title and name back. Paths are Nest-relative.
 */
export const UndoActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("move"),
    from: z.string(),
    to: z.string(),
    /** Restore these values just before moving the folder back. */
    retitle: z.object({ title: z.string().nullable(), name: z.string().nullable() }).optional(),
  }),
  z.object({ action: z.literal("trash"), path: z.string() }),
  z.object({ action: z.literal("restore"), entryId: IdSchema, path: z.string() }),
  z.object({
    action: z.literal("retitle"),
    path: z.string(),
    title: z.string().nullable(),
    name: z.string().nullable(),
  }),
  z.object({
    action: z.literal("move-blocks"),
    /** The block move to undo. */
    changeId: IdSchema,
    path: z.string(),
    /** Whether `path` gets the blocks. If not, they only leave it. */
    restores: z.boolean(),
    /** New pages that stay because they changed since. */
    keep: z.array(z.string()),
  }),
]);
export type UndoAction = z.infer<typeof UndoActionSchema>;

/**
 * One action an undo ran, by the ID it got as a change of its own: a move (back, or forward again
 * when an undo is undone), a move to trash, or a restore. Paths are Nest-relative.
 */
export const UndoStepSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("move"), id: IdSchema, from: z.string(), to: z.string() }),
  z.object({ action: z.literal("trash"), id: IdSchema, path: z.string() }),
  z.object({ action: z.literal("restore"), id: IdSchema, path: z.string() }),
  z.object({ action: z.literal("retitle"), id: IdSchema, path: z.string() }),
  z.object({
    action: z.literal("move-blocks"),
    id: IdSchema,
    path: z.string(),
    blocks: z.enum(["restored", "removed", "unconfirmed"]),
    kept: z.array(z.string()),
  }),
]) satisfies z.ZodType<UndoStep>;

/**
 * An undo while it runs, `.nido/transactions/undos/<id>.json`: the actions it planned and those
 * done, one step each, in order. It's removed once the undo is done. One left behind is an undo
 * that stopped partway; `recoverUndo` runs what's left. `pendingTransferId` names a move it ran
 * that stopped, which recovery finishes first, or the move of blocks it was writing.
 */
export const UndoJournalSchema = z.object({
  schema: z.literal("nido.undo-transaction.v1"),
  id: IdSchema,
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  /** The change it undoes. */
  undoes: IdSchema,
  startedAt: z.string().datetime(),
  actions: z.array(UndoActionSchema),
  done: z.array(UndoStepSchema),
  pendingTransferId: IdSchema.nullable(),
  runner: ChangeRunnerSchema,
});
export type UndoJournal = z.infer<typeof UndoJournalSchema>;

/**
 * The record of one finished undo, `.nido/audit/undos/<id>.json`. An undo is a change of its own:
 * undoing it undoes its steps, newest first, which redoes what it undid.
 */
export const UndoRecordSchema = z.object({
  schema: z.literal("nido.undo-audit.v1"),
  id: IdSchema,
  principal: z.literal("local-owner"),
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  /** The change it undid. */
  undoes: IdSchema,
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  /** Finished by `recoverUndo` after it stopped partway. */
  recovered: z.boolean(),
  steps: z.array(UndoStepSchema),
});
export type UndoRecord = z.infer<typeof UndoRecordSchema>;

/** An undo that stopped partway, as `listUnfinishedUndos` gives it. */
export type UnfinishedUndo = {
  id: string;
  /** The change it undoes. */
  undoes: string;
  startedAt: string;
  /** How many of its actions are done, of how many. */
  done: number;
  total: number;
};

export type UndoChangeOptions = {
  /** How the undo was asked: `local-cli` from `nido undo`, `local-api` from the API. */
  authority: TransferAuthority;
  sender?: ChangeSender;
  now?: () => Date;
  /** Supply a fresh UUIDv7 when the caller needs the undo ID before the undo starts. */
  id?: string;
  /**
   * Wrap each step to record its effects as soon as it ends. Call `run` once and pass through its
   * result or error.
   */
  aroundStep?: (action: UndoAction, run: () => Promise<UndoStep>) => Promise<UndoStep>;
  /** Receives the move ID after Core saves it in the journal and before the move starts. */
  onMove?: (transferId: string) => void;
};

/**
 * Why a change wasn't undone: no change has the ID; a delete, which leaves nothing to bring back;
 * its items changed since, or their record can't tell; something it would bring back is no longer
 * in the trash; it came from another Nest; it didn't finish; its record is from before undo; an
 * action it needs refused or failed; or it stopped after some steps ran (`incomplete`).
 */
export type UndoErrorCode =
  | "not-found"
  | "deleted"
  | "changed"
  | "not-in-trash"
  | "other-nest"
  | "unfinished"
  | "too-old"
  | "refused"
  | "incomplete";

/** A refused or failed undo. Its message is the sentence clients show. */
export class UndoError extends Error {
  constructor(
    readonly code: UndoErrorCode,
    message: string,
    /** For `incomplete`: the undo's ID, to recover it by, and the steps that ran. */
    readonly partial: UndoResult | null = null,
    /**
     * A failed move can roll back or stop partway. If it stops partway, some or all of the item may
     * be at either path. `null` means nothing moved.
     */
    readonly moveEnded: "rolled-back" | "stopped" | null = null,
    /** A confirmed cause lets clients explain the failure without parsing the error message. */
    readonly reason: UndoCause | null = null,
  ) {
    super(message);
    this.name = "UndoError";
  }
}

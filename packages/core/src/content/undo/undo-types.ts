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
import { undoText } from "./undo-text.js";

export type { UndoResult, UndoStep };

/** The undos that haven't finished, one journal each. */
export const UNDO_TRANSACTIONS_RELATIVE_DIR = posix.join(".nido", "transactions", "undos");

const IdSchema = z.string().refine(isValidUuidv7, "Expected UUIDv7");

/**
 * An undo can move an item, send it to the trash, restore it, or restore a page's title and saved
 * name. Paths are relative to each Nest. Only moves between Nests require explicit Nest IDs.
 */
export const UndoActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("move"),
    from: z.string(),
    to: z.string(),
    fromNestId: IdSchema.optional(),
    toNestId: IdSchema.optional(),
    /** Restore these values just before moving the folder back. */
    retitle: z.object({ title: z.string().nullable(), name: z.string().nullable() }).optional(),
  }),
  z.object({ action: z.literal("trash"), path: z.string(), nestId: IdSchema.optional() }),
  z.object({
    action: z.literal("restore"),
    entryId: IdSchema,
    path: z.string(),
    nestId: IdSchema.optional(),
  }),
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
  z.object({
    action: z.literal("move"),
    id: IdSchema,
    from: z.string(),
    to: z.string(),
    fromNestId: IdSchema.optional(),
    toNestId: IdSchema.optional(),
    fromNestName: z.string().optional(),
    toNestName: z.string().optional(),
  }),
  z.object({
    action: z.literal("trash"),
    id: IdSchema,
    path: z.string(),
    nestId: IdSchema.optional(),
  }),
  z.object({
    action: z.literal("restore"),
    id: IdSchema,
    path: z.string(),
    nestId: IdSchema.optional(),
  }),
  z.object({ action: z.literal("retitle"), id: IdSchema, path: z.string() }),
  z.object({
    action: z.literal("move-blocks"),
    id: IdSchema,
    path: z.string(),
    blocks: z.enum(["restored", "removed", "unconfirmed"]),
    kept: z.array(z.string()),
  }),
]) satisfies z.ZodType<UndoStep>;

const JournalNestSchema = z.object({ id: IdSchema, name: z.string() });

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
  /** `here` is where undo started. Recovery uses both names as recorded for the move. */
  nests: z.object({ here: JournalNestSchema, other: JournalNestSchema }).nullable().default(null),
  runner: ChangeRunnerSchema,
});
export type UndoJournal = z.infer<typeof UndoJournalSchema>;

/**
 * Store each completed undo in `.nido/audit/undos/<id>.json`. Both Nests keep the same record for
 * a move between them. Undoing this record reverses its steps in order from newest to oldest,
 * redoing the original change.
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

/** A running or interrupted undo returned by `listUnfinishedUndos`. */
export type UnfinishedUndo = {
  id: string;
  /** The change it undoes. */
  undoes: string;
  startedAt: string;
  /** How many of its actions are done, of how many. */
  done: number;
  total: number;
  /** Recovery must wait until the current process stops running this undo. */
  running: boolean;
};

/** State of an unfinished undo when recovery checks its journal. */
export type UnfinishedUndoState = {
  /** ID of the change being undone. */
  undoes: string;
  running: boolean;
  /** ID of the other Nest if the move crossed Nest boundaries. */
  otherNestId: string | null;
  /** Recovery must finish or roll back this move before the next step. */
  pendingMove: Extract<UndoAction, { action: "move" }> | null;
};

/** An undo journal that can't be read. A person has to fix or delete the file. */
export type UnreadableUndo = { id: string; path: string; message: string };

export type UndoChangeOptions = {
  /** How the undo was asked: `local-cli` from `nido undo`, `local-api` from the API. */
  authority: TransferAuthority;
  /** Undoing a move between Nests requires the Home's Nest list to locate the other Nest. */
  homePath?: string | null;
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
 * Why undo failed. `deleted` covers permanent deletion itself and a block move whose saved text was
 * cleared for deletion. `changed` includes cases where the record can't confirm that the items are
 * unchanged. `other-nest` means the item came from outside all Nests or belongs to a missing Nest.
 * `incomplete` means some steps ran before undo stopped.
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

type UndoErrorDetails = {
  /** For `incomplete`: the undo's ID, to recover it by, and the steps that ran. */
  partial?: UndoResult | null;
  /**
   * A failed move can roll back or stop partway. If it stops partway, some or all of the item may
   * be at either path. `null` means nothing moved.
   */
  moveEnded?: "rolled-back" | "stopped" | null;
  /**
   * Copied files that recovery kept because their originals changed or are gone. Paths are
   * relative to the Nest the undo was moving the item to.
   */
  keptPaths?: readonly string[];
  /** A confirmed cause lets clients explain the failure without parsing the error message. */
  reason?: UndoCause | null;
};

/** A refused or failed undo. Its message is the sentence clients show. */
export class UndoError extends Error {
  readonly partial: UndoResult | null;
  readonly moveEnded: "rolled-back" | "stopped" | null;
  readonly keptPaths: readonly string[];
  readonly reason: UndoCause | null;

  constructor(
    readonly code: UndoErrorCode,
    message: string,
    details: UndoErrorDetails = {},
  ) {
    super(message);
    this.name = "UndoError";
    this.partial = details.partial ?? null;
    this.moveEnded = details.moveEnded ?? null;
    this.keptPaths = details.keptPaths ?? [];
    this.reason = details.reason ?? null;
  }
}

export const journalRelativePath = (id: string) =>
  posix.join(UNDO_TRANSACTIONS_RELATIVE_DIR, `${id}.json`);

/**
 * Another undo has to be recovered first, or its journal deleted if `isDamaged`. The message names
 * the journal relative to its Nest. The CLI uses the other fields to say what to run or delete.
 */
export class EarlierUndoInterrupted extends UndoError {
  constructor(
    readonly undoId: string,
    /** The Nest that holds the journal, which can be the other one. */
    readonly nestRoot: string,
    readonly isDamaged: boolean,
  ) {
    super(
      "unfinished",
      isDamaged ? undoText.undoDamaged(journalRelativePath(undoId)) : undoText.undoInterrupted(),
      { reason: "earlier-undo" },
    );
    this.name = "EarlierUndoInterrupted";
  }
}

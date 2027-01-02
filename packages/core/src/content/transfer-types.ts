import { RecordedSenderSchema, type ChangeSender } from "./change-sender.js";
import { z } from "zod";
import type { FileSystem } from "../filesystem/filesystem.js";
import type { AdoptionConflictCode } from "./adoption.js";
import type { ProtectedName } from "./mutation-safety.js";
import type { MoveLinkPlan } from "./move-links.js";
import type { TrashEntry } from "./trash-types.js";
import type { DiscoveryEntry } from "./types.js";

export type ContentTransferOperation = "copy" | "move";

export type TransferSnapshotEntry =
  | { path: string; kind: "directory" }
  | { path: string; kind: "file"; sha256: string; bytes: number };

export type ContentTransferSnapshot = {
  kind: "file" | "directory";
  entries: TransferSnapshotEntry[];
  digest: string;
  totalBytes: number;
};

export type ContentTransferConflictCode =
  | AdoptionConflictCode
  | "source-tree-unsafe"
  | "source-identity-conflict"
  | "source-target-overlap"
  /** A copy would copy a Page whose `nido:` block can't be read, with whatever ID it holds. */
  | "copy-would-duplicate-identity"
  /** A copy would copy a chat's transcript, whose folder is named after the chat. */
  | "copy-would-duplicate-chat"
  | "target-identity-conflict"
  | "target-not-in-nest"
  | "stale-source"
  | "stale-target"
  /** A file with pending link edits changed after the move or copy was planned. */
  | "stale-links";

/** Which check failed between reviewing a transfer and running it. */
export type TransferCheckFailure =
  | "plan-incomplete"
  | "approval-mismatch"
  | "source-changed"
  | "source-missing"
  | "source-unreadable"
  | "source-read-only"
  | "target-taken"
  | "target-parent-missing"
  | "target-read-only"
  | "target-nest"
  | "links-changed"
  | "links-missing";

export type ContentTransferConflict = {
  reason?: TransferCheckFailure;
  code: ContentTransferConflictCode;
  message: string;
  path: string;
  /** For `target-protected`: the `.nido` or `.git` in the target, when Core can name it. */
  protectedName?: ProtectedName;
};

export type ContentTransferPlan = {
  schema: "nido.transfer-plan.v1";
  id: string;
  operation: ContentTransferOperation;
  status: "ready" | "conflict";
  source: DiscoveryEntry | null;
  sourceRootPath: string;
  sourcePath: string;
  targetRootPath: string;
  targetPath: string;
  nestRootPath: string | null;
  sourceNestRootPath?: string | null;
  identityMigrations?: ContentIdentityMigration[];
  snapshot: ContentTransferSnapshot | null;
  conflicts: ContentTransferConflict[];
  /**
   * Planned link edits for a move or copy. A copy can also affect links in the original
   * and in other files that refer to it.
   */
  links?: MoveLinkPlan | null;
  /** For a copy: the copied Pages that get a new ID or title. */
  copiedPages?: CopiedPage[];
  /** The item at the target goes to trash when the transfer runs, before anything is copied. */
  replacesTarget?: boolean;
  requiresConfirmation: true;
};

/**
 * What to do when the target's name is taken: keep both, giving what arrives the first free
 * "name (2)", or replace, moving the item there to trash first. Without it, a taken name is the
 * conflict `target-exists`.
 */
export type ContentTransferIfTaken = "keep-both" | "replace";

/**
 * The record kinds a transfer carries. Symlinks are refused, and unsupported items can't be
 * transferred.
 */
export const TransferredRecordKindSchema = z.enum(["file", "container", "page", "reference"]);
export type TransferredRecordKind = z.infer<typeof TransferredRecordKindSchema>;

export type ContentIdentityMigration = {
  id: string;
  targetId?: string;
  kind: TransferredRecordKind;
  sourceNestRootPath: string;
  sourcePath: string;
  targetNestRootPath: string;
  targetPath: string;
};

/**
 * The CLI can prompt for approval, accept `--yes`, or run `nido move` without prompting.
 * For `local-api`, check `sender` to tell a signed-in browser from a program using the API key.
 */
export const TransferAuthoritySchema = z.enum([
  "local-interactive",
  "local-scripted",
  "local-api",
  "local-cli",
]);
export type TransferAuthority = z.infer<typeof TransferAuthoritySchema>;

/**
 * Other processes use this identity to check whether the change is still running.
 * Older records and records with a cleared runner both read as null.
 */
export const ChangeRunnerSchema = z
  .object({ pid: z.number().int().positive(), startedAt: z.string().nullable() })
  .nullable()
  .default(null);

export type ContentTransferApproval = {
  confirmed: true;
  planId: string;
  authority: TransferAuthority;
  sender?: ChangeSender;
  /** ID of the title change to undo with this move. */
  retitleId?: string;
};

/**
 * What a transfer did. `replaced`: the trash entry of the item a Replace moved out of the target,
 * while it's still in the trash. A transfer that's done keeps it there; one blocked or rolled back
 * puts it back, and names it only when it couldn't.
 */
export type ContentTransferExecutionResult =
  | {
      status: "complete";
      id: string;
      operation: ContentTransferOperation;
      sourcePath: string;
      targetPath: string;
      auditPath: string;
      recovered: boolean;
      /** Link updates and skipped files across the transfer, including files that stayed in place. */
      links: TransferLinkResult | null;
      /**
       * The target Nest and whether the transfer came from another Nest. For moves between Nests,
       * `movedFromNest` gives the source root. `undo` is null for recovered transfers, moves from
       * outside all Nests, and moves between Nests without both IDs.
       */
      undo: { nestRootPath: string; fromOtherNest: boolean; movedFromNest?: string } | null;
      replaced?: TrashEntry;
    }
  | { status: "blocked"; conflicts: ContentTransferConflict[]; replaced?: TrashEntry }
  | {
      status: "interrupted";
      id: string;
      message: string;
      /** The file system error code that stopped recovery, if available. */
      systemCode?: string;
      recovery: "rolled-back" | "required";
      /**
       * Copied files that recovery kept while rolling back because their originals changed or are
       * gone. Paths are relative to the target Nest. Omitted if recovery removed everything.
       */
      keptPaths?: string[];
      transactionPath: string | null;
      replaced?: TrashEntry;
    };

export type TransferFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "writeText" | "mkdir" | "readdir" | "remove" | "rename" | "isWritable"
> &
  Pick<
    Partial<FileSystem>,
    | "readBytes"
    | "readByteChunks"
    | "writeBytesExclusive"
    | "writeTextExclusive"
    | "appendText"
    | "copyFileExclusive"
    | "mkdirExclusive"
    | "removeFile"
    | "removeDirectory"
    | "describe"
    | "chmod"
    | "chown"
    | "syncFile"
  >;

export type ContentTransferPlanOptions = ContentTransferOptions & {
  /** When the target's name is taken. */
  ifTaken?: ContentTransferIfTaken;
  /** Leave every link as written during a move or copy. */
  leaveLinks?: boolean;
  /** Absolute paths of files and folders whose links the move or copy should leave as written. */
  leaveLinksIn?: string[];
};

/** The link step's result: the files it edited and those it left. */
export type TransferLinkResult = {
  edited: Extract<LinkFileOutcome, { outcome: "edited" }>[];
  skipped: Extract<LinkFileOutcome, { outcome: "skipped" }>[];
};

export type ContentTransferOptions = {
  fs?: TransferFileSystem;
  idFactory?: () => string;
  now?: () => string;
};

export const SnapshotEntrySchema = z.discriminatedUnion("kind", [
  z.object({ path: z.string(), kind: z.literal("directory") }),
  z.object({
    path: z.string(),
    kind: z.literal("file"),
    sha256: z.string(),
    bytes: z.number().int().nonnegative(),
  }),
]);

export const SnapshotSchema = z.object({
  kind: z.enum(["file", "directory"]),
  entries: z.array(SnapshotEntrySchema),
  digest: z.string(),
  totalBytes: z.number().int().nonnegative(),
});

const ContentIdentityMigrationSchema = z.object({
  id: z.string(),
  targetId: z.string().optional(),
  // Wider than before, so transactions saved with only file and folder records still parse.
  kind: TransferredRecordKindSchema,
  sourceNestRootPath: z.string(),
  sourcePath: z.string(),
  targetNestRootPath: z.string(),
  targetPath: z.string(),
});

const ChangeSchema = z.object({ from: z.string(), to: z.string() });

/**
 * A copied Page file the copy changes, by its path in the snapshot: its frontmatter's ID, and the
 * saved title of a Page folder that Keep both numbered. `record`: the record a copy Nido may not
 * edit keeps its new ID in, the Page's place in its Nest and that ID; its file is left as copied.
 * That's a copy in a Git repository below the Nest's top, a read-only one, or one whose ID can't
 * be swapped safely.
 */
export const CopiedPageSchema = z.object({
  path: z.string(),
  id: ChangeSchema.nullable(),
  title: ChangeSchema.nullable(),
  record: z.object({ nestRootPath: z.string(), path: z.string(), id: z.string() }).optional(),
});
export type CopiedPage = z.infer<typeof CopiedPageSchema>;

const LinkEditFileSchema = z.object({
  nestRootPath: z.string(),
  path: z.string(),
  editNestRootPath: z.string(),
  editPath: z.string(),
  movesWithSource: z.boolean(),
  sha256: z.string(),
  edits: z.array(
    z.object({
      start: z.number().int().nonnegative(),
      end: z.number().int().nonnegative(),
      line: z.number().int().positive(),
      before: z.string(),
      after: z.string(),
      replacement: z.string(),
      note: z.enum(["made-full-path", "still-broken"]).nullable(),
    }),
  ),
});

/** A file of a move's link step, by its Nest and its path before the move. */
const LinkFileKeySchema = z.object({ nestRootPath: z.string(), path: z.string() });

/** The file's place after the move, where it's edited. */
const LinkFilePlacesSchema = LinkFileKeySchema.extend({
  editNestRootPath: z.string(),
  editPath: z.string(),
});

const SkippedReasonSchema = z.enum([
  "git-repository",
  "syncthing",
  "unwritable",
  "not-utf8",
  "unreadable",
  "check-failed",
  "changed",
]);

/** What the link step did with one file. */
export const LinkFileOutcomeSchema = z.discriminatedUnion("outcome", [
  LinkFilePlacesSchema.extend({
    outcome: z.literal("edited"),
    links: z.number().int().nonnegative(),
  }),
  LinkFilePlacesSchema.extend({
    outcome: z.literal("skipped"),
    reason: SkippedReasonSchema,
    links: z.number().int().nonnegative().nullable(),
  }),
]);
export type LinkFileOutcome = z.infer<typeof LinkFileOutcomeSchema>;

export const TransferTransactionSchema = z.object({
  // v2 keeps its per-entry progress in a separate log (`transfer-state.ts`). v1 has none, so its
  // record alone is the whole state. An older Nido refuses v2 rather than miss the log. v3 adds a
  // move's link step, which an older Nido would skip. v4 adds a copy's new Page IDs, which an older
  // Nido would skip too, leaving the copy with the original's IDs. v5 stores the title change ID
  // (`retitleId`). Older versions refuse recovery because they would lose that ID when recording
  // the move.
  schema: z.enum([
    "nido.transfer-transaction.v1",
    "nido.transfer-transaction.v2",
    "nido.transfer-transaction.v3",
    "nido.transfer-transaction.v4",
    "nido.transfer-transaction.v5",
  ]),
  id: z.string(),
  operation: z.enum(["copy", "move"]),
  stage: z.enum(["copying", "verifying", "removing-source", "updating-links", "finalizing"]),
  authority: TransferAuthoritySchema,
  // Recovery must credit the original request even if another client finishes the transfer.
  sender: RecordedSenderSchema,
  startedAt: z.string(),
  updatedAt: z.string(),
  /** Recovery checks this process before resuming the transfer. */
  runner: ChangeRunnerSchema,
  sourceRootPath: z.string(),
  sourcePath: z.string(),
  targetRootPath: z.string(),
  targetPath: z.string(),
  nestRootPath: z.string(),
  sourceNestRootPath: z.string().nullable().default(null),
  /**
   * Save both Nests' IDs and names when the move starts so recovery can reuse them.
   * If a Nest's `nest.json` can't be read, its ID and name are both null.
   */
  sourceNestId: z.string().nullable().default(null),
  sourceNestName: z.string().nullable().default(null),
  targetNestId: z.string().nullable().default(null),
  targetNestName: z.string().nullable().default(null),
  identityMigrations: z.array(ContentIdentityMigrationSchema).default([]),
  // Transitional read support for transactions written during early reconciliation dogfood.
  identityMigration: ContentIdentityMigrationSchema.nullable().optional(),
  snapshot: SnapshotSchema,
  createdTargetPaths: z.array(z.string()),
  removedSourcePaths: z.array(z.string()),
  pendingTargetPath: z.string().nullable(),
  pendingSourcePath: z.string().nullable(),
  /** The files whose links the move updates, as the reviewed plan has them. */
  linkFiles: z.array(LinkEditFileSchema).default([]),
  /** The copied Pages that get a new ID or title, written once the copy is verified. */
  copiedPages: z.array(CopiedPageSchema).default([]),
  /** What the link step did, file by file. */
  linkOutcomes: z.array(LinkFileOutcomeSchema).default([]),
  /** Carry the title change ID into the move's audit record. */
  retitleId: z.string().nullable().default(null),
  /** A file being written, with the sha256 it has once written, so recovery knows it's done. */
  pendingLinkFile: LinkFileKeySchema.extend({
    // Where it's written. Older records leave it out: a move edits each file in one place.
    editNestRootPath: z.string().optional(),
    editPath: z.string().optional(),
    sha256: z.string(),
    links: z.number().int(),
  })
    .nullable()
    .default(null),
});

export type TransferTransaction = z.infer<typeof TransferTransactionSchema>;

/**
 * One step of a transfer's progress: the fields it sets, with a path added to
 * `createdTargetPaths` or `removedSourcePaths`. One line of the progress log each.
 */
export const TransferProgressSchema = z
  .object({
    at: z.string(),
    pendingTargetPath: z.string().nullable().optional(),
    createdTargetPath: z.string().optional(),
    pendingSourcePath: z.string().nullable().optional(),
    removedSourcePath: z.string().optional(),
    pendingLinkFile: TransferTransactionSchema.shape.pendingLinkFile.optional(),
    linkOutcome: LinkFileOutcomeSchema.optional(),
  })
  .strict();

export type TransferProgress = Omit<z.infer<typeof TransferProgressSchema>, "at">;

/**
 * What undo reads of a transfer's audit record, `.nido/audit/transfers/<id>.json`. v3 adds how the
 * transfer left things, so its undo can tell whether they changed since; a v2 record, from before
 * undo, can't be undone. v4 links the move to its title change through `retitleId`. Older versions
 * refuse undo because they would restore only the folder name.
 */
export const TransferAuditRecordSchema = z.object({
  schema: z.enum(["nido.transfer-audit.v2", "nido.transfer-audit.v3", "nido.transfer-audit.v4"]),
  id: z.string(),
  operation: z.enum(["copy", "move"]),
  source: z.discriminatedUnion("scope", [
    z.object({
      scope: z.literal("nest"),
      relation: z.enum(["same", "other"]),
      path: z.string(),
      /** For moves between Nests, the source Nest's ID and name at the start of the move. */
      nestId: z.string().nullable().default(null),
      nestName: z.string().nullable().default(null),
    }),
    z.object({ scope: z.literal("external"), name: z.string() }),
  ]),
  /** From the top of the Nest that holds the record. */
  targetPath: z.string(),
  outcome: z.enum(["complete", "interrupted", "rolled-back"]),
  /** Finished by `nido recover`: it doesn't know what a Replace moved to trash, if anything. */
  recovered: z.boolean().default(false),
  /** The target's snapshot digest once done, as `scanTransferSnapshot` gives it. */
  digest: z.string().nullable().default(null),
  /** Files outside the target whose links changed. A null SHA-256 means the read failed. */
  editedFiles: z.array(z.object({ path: z.string(), sha256: z.string().nullable() })).default([]),
  /** The trash entry of the item its Replace moved out of the target. */
  replacedTrashEntryId: z.string().nullable().default(null),
  /** Undo restores this title change before moving the folder back. */
  retitleId: z.string().nullable().default(null),
  /** For `rolled-back`: copied files that recovery left at the target, as Nest-relative paths. */
  keptPaths: z.array(z.string()).default([]),
  /** Keep link counts and skipped paths so later calls can report the transfer result. */
  links: z
    .object({
      edited: z.array(z.object({ links: z.number() })),
      skipped: z.array(
        z.object({
          nest: z.enum(["same", "other"]),
          path: z.string(),
          reason: SkippedReasonSchema,
        }),
      ),
    })
    .nullable()
    .catch(null),
});
export type TransferAuditRecord = z.infer<typeof TransferAuditRecordSchema>;

/**
 * Both Nests use the same move ID in `.nido/audit/transfers/<id>.json`. The source schema tells
 * `undoChange` to look up the target record instead of treating the move as local. The source
 * record omits edits because the move never edits files that stay in the source Nest.
 */
export const TransferSourceRecordSchema = z.object({
  schema: z.literal("nido.transfer-source-audit.v1"),
  id: z.string(),
  operation: z.literal("move"),
  principal: z.literal("local-owner"),
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  /** Original path relative to the source Nest root. */
  sourcePath: z.string(),
  /**
   * The path is relative to the destination Nest's root. The ID and name are those of
   * the destination Nest when the move started, or null if unknown.
   */
  target: z.object({
    nestId: z.string().nullable(),
    nestName: z.string().nullable().default(null),
    path: z.string(),
  }),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
  /** Stays `interrupted` until the move records its final outcome. */
  outcome: z.enum(["complete", "interrupted", "rolled-back"]),
  recovered: z.boolean(),
  /** For `rolled-back`: copied files that recovery left in the target Nest. */
  keptPaths: z.array(z.string()).default([]),
  runner: ChangeRunnerSchema,
});
export type TransferSourceRecord = z.infer<typeof TransferSourceRecordSchema>;

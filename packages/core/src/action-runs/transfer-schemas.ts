import { z } from "zod";
import {
  LinkFileOutcomeSchema,
  type ContentTransferConflict,
  type ContentTransferExecutionResult,
} from "../content/transfer-types.js";
import { TrashEntrySchema } from "../content/trash-types.js";

export const TransferConflictSchema = z.strictObject({
  reason: z
    .enum([
      "plan-incomplete",
      "approval-mismatch",
      "source-changed",
      "source-missing",
      "source-unreadable",
      "source-read-only",
      "target-taken",
      "target-parent-missing",
      "target-read-only",
      "target-nest",
      "links-changed",
      "links-missing",
    ])
    .optional(),
  code: z.enum([
    "source-not-found",
    "source-unsafe",
    "source-protected",
    "source-symlink",
    "source-invalid-reference",
    "source-unsupported",
    "target-unsafe",
    "target-protected",
    "target-exists",
    "target-parent-missing",
    "target-parent-not-directory",
    "source-tree-unsafe",
    "source-identity-conflict",
    "source-target-overlap",
    "copy-would-duplicate-identity",
    "copy-would-duplicate-chat",
    "target-identity-conflict",
    "target-not-in-nest",
    "stale-source",
    "stale-target",
    "stale-links",
  ]),
  message: z.string(),
  path: z.string(),
  protectedName: z.strictObject({ name: z.string(), ownName: z.boolean() }).optional(),
}) satisfies z.ZodType<ContentTransferConflict>;

const [EditedLinksSchema, SkippedLinksSchema] = LinkFileOutcomeSchema.options;

export const TransferResultSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("complete"),
    id: z.string(),
    operation: z.enum(["copy", "move"]),
    sourcePath: z.string(),
    targetPath: z.string(),
    auditPath: z.string(),
    recovered: z.boolean(),
    links: z
      .strictObject({ edited: z.array(EditedLinksSchema), skipped: z.array(SkippedLinksSchema) })
      .nullable(),
    undo: z
      .strictObject({
        nestRootPath: z.string(),
        fromOtherNest: z.boolean(),
        movedFromNest: z.string().optional(),
      })
      .nullable(),
    replaced: TrashEntrySchema.optional(),
  }),
  z.strictObject({
    status: z.literal("blocked"),
    conflicts: z.array(TransferConflictSchema),
    replaced: TrashEntrySchema.optional(),
  }),
  z.strictObject({
    status: z.literal("interrupted"),
    id: z.string(),
    message: z.string(),
    systemCode: z.string().optional(),
    recovery: z.enum(["rolled-back", "required"]),
    keptPaths: z.array(z.string()).optional(),
    transactionPath: z.string().nullable(),
    replaced: TrashEntrySchema.optional(),
  }),
]) satisfies z.ZodType<ContentTransferExecutionResult>;

import { z } from "zod";
import type {
  EditBlock,
  EditRefusal,
  KeptBefore,
  MergeReport,
  PageEdit,
  RetakeStretch,
  TextChange,
} from "../content/content-contract.js";

/**
 * Check only the range of blocks to replace and the list of replacements. Only the API
 * sends edits in the editor's block format, and its route schema already checks every block.
 * Duplicating that schema here would let the two drift apart.
 */
export const PageEditSchema = z.strictObject({
  parent: z.string().nullable(),
  from: z.number(),
  to: z.number(),
  blocks: z.array(z.custom<EditBlock>((block) => typeof block === "object" && block !== null)),
}) satisfies z.ZodType<PageEdit>;

/** Nido treats files with a zero byte as binary. */
export const FileTextSchema = z
  .string()
  .refine((text) => !text.includes("\0"), { error: "Remove the zero bytes from the text." });

const RetakeSchema = z.strictObject({
  parent: z.string().nullable(),
  from: z.number(),
  to: z.number(),
  sent: z.number(),
}) satisfies z.ZodType<RetakeStretch>;

const TextChangeSchema = z.strictObject({
  from: z.number(),
  to: z.number(),
  text: z.string(),
}) satisfies z.ZodType<TextChange>;

const keptPairs = {
  keptBoth: z.array(z.strictObject({ theirs: z.array(z.string()), mine: z.array(z.string()) })),
  tableRows: z.array(
    z.strictObject({
      table: z.string(),
      rows: z.array(
        z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("kept-both"), theirs: z.number(), mine: z.number() }),
          z.strictObject({ kind: z.literal("kept"), row: z.number() }),
          z.strictObject({ kind: z.literal("kept-against-delete"), row: z.number() }),
        ]),
      ),
    }),
  ),
};

export const KeptBeforeSchema = z.strictObject({
  revision: z.string(),
  ...keptPairs,
}) satisfies z.ZodType<KeptBefore>;

const MergeReportSchema = z.strictObject({
  fromOutside: z.boolean(),
  ...keptPairs,
  kept: z.array(z.string()),
  keptAgainstDelete: z.array(z.string()),
  strayCellsDropped: z.number(),
  keptBeforeUnplaced: z.number().optional(),
  keptBothUnmarked: z.number().optional(),
}) satisfies z.ZodType<MergeReport>;

/** Clients use these fields to reconstruct the saved text from the starting text. */
export const newTextFields = {
  revision: z.string(),
  change: TextChangeSchema,
  retake: z.array(RetakeSchema),
};

export const SavedTextSchema = z.strictObject({
  status: z.literal("saved"),
  /** Relative to the Nest where the page was found. */
  path: z.string(),
  ...newTextFields,
  report: MergeReportSchema,
  /** After a merge, this describes the starting text with only the editor's edits applied. */
  own: z.strictObject(newTextFields).optional(),
});

export const EditsRefusedSchema = z.strictObject({
  status: z.literal("refused"),
  refused: z.array(
    z.strictObject({
      edit: z.number(),
      reason: z.enum(["malformed", "cannot-write", "changes-other-text"]),
      message: z.string(),
    }) satisfies z.ZodType<EditRefusal>,
  ),
});

export const TextNotSavedSchema = z.strictObject({
  status: z.enum([
    "send-start-text",
    "start-text-mismatch",
    "changed-again",
    "read-only",
    "not-permitted",
  ]),
});

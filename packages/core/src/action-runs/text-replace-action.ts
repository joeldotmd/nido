import { join } from "node:path";
import { z } from "zod";
import { refuseGitIgnored } from "../content/git-ignored-path.js";
import {
  replaceTextInFile,
  type TextReplacement,
  type TextReplaceOutcome,
} from "../content/page-edit/text-replace.js";
import {
  currentPath,
  type NestActionContext,
  type RepositoryActionContext,
  type WritingContext,
} from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import { FileTextSchema } from "./text-schemas.js";

const MAX_EDITS = 50;

const ReplacementSchema = z
  .strictObject({
    /** Must match exactly once unless `all` is true. Omit to append `newText`. */
    oldText: z.string().min(1, "Enter the text to replace, or leave out `oldText`.").optional(),
    newText: FileTextSchema,
    all: z.boolean().optional(),
  })
  .refine(({ oldText, newText }) => oldText !== undefined || newText !== "", {
    error: "Enter the text to add.",
  })
  .refine(({ oldText, all }) => oldText !== undefined || !all, {
    error: "To replace all matches, include `oldText`.",
  }) satisfies z.ZodType<TextReplacement>;

const TextReplacedSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("replaced"), path: z.string(), replaced: z.number() }),
  z.strictObject({ status: z.literal("no-match"), edit: z.number() }),
  z.strictObject({
    status: z.literal("several-matches"),
    edit: z.number(),
    count: z.number(),
    lines: z.array(z.number()),
  }),
  z.strictObject({
    status: z.literal("too-large"),
    edit: z.number(),
    maxBytes: z.number(),
  }),
  z.strictObject({
    status: z.literal("page-id"),
    problem: z.enum(["added", "changed", "removed", "unreadable"]),
  }),
  z.strictObject({ status: z.enum(["changed-again", "read-only", "not-permitted"]) }),
]);

type TextReplaced = z.output<typeof TextReplacedSchema>;

/**
 * Replace or append text in a page or any other text file. The editor uses `text edit`, which
 * takes blocks and a revision. Paths start at the root of the Nest or repository even when the
 * context's `folder` is a subfolder.
 */
export const textReplaceAction = defineWritingAction(
  actionFacts("text replace"),
  {
    input: z.strictObject({
      path: z.string(),
      edits: z.array(ReplacementSchema).min(1).max(MAX_EDITS),
    }),
    output: TextReplacedSchema,
  },
  async (
    { path, edits },
    context: WritingContext<TextReplaced> & (NestActionContext | RepositoryActionContext),
  ): Promise<TextReplaced> => {
    const at = currentPath(context, path);
    const keepPageId = context.nestRoot !== undefined;
    const root = context.nestRoot ?? context.repositoryRoot;
    if (!keepPageId) await refuseGitIgnored(root, join(root, at), "file");
    const outcome: TextReplaceOutcome = await replaceTextInFile(root, at, edits, { keepPageId });
    return outcome.status === "replaced" ? { ...outcome, path: at } : outcome;
  },
);

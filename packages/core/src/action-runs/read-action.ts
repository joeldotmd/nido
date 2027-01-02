import { z } from "zod";
import type { TrashedMark } from "../content/content-contract.js";
import { NidoPageMetadataSchema } from "../content/page-metadata.js";
import { readLines } from "../content/line-read.js";
import { readContent } from "../content/read.js";
import {
  readContentOrTrashed,
  readLinesOrTrashed,
  type ContentReadWithTrash,
  type LinesReadWithTrash,
} from "../content/trash-read.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import {
  ContainerNodeSchema,
  DiscoveryEntrySchema,
  FileNodeSchema,
  PageNodeSchema,
  ReferenceNodeSchema,
} from "./entry-schemas.js";
import { ItemIssueSchema } from "./item-schemas.js";

const TrashedMarkSchema = z.strictObject({
  entryId: z.string(),
  path: z.string().nullable(),
  trashedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
}) satisfies z.ZodType<TrashedMark>;

const trashFields = {
  trash: TrashedMarkSchema.optional(),
  trashedAtPath: z.array(TrashedMarkSchema).optional(),
};

export const ReadAnswerSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("page"),
    node: PageNodeSchema,
    body: z.string(),
    source: z.string(),
    metadata: NidoPageMetadataSchema.nullable(),
    issues: z.array(ItemIssueSchema),
    children: z.array(DiscoveryEntrySchema),
    ...trashFields,
  }),
  z.strictObject({
    kind: z.literal("container"),
    node: ContainerNodeSchema,
    presentation: z.strictObject({
      kind: z.literal("generated-container"),
      children: z.array(DiscoveryEntrySchema),
      actions: z.strictObject({
        addPageContent: z.literal(true),
        createChildPage: z.literal(true),
      }),
    }),
    ...trashFields,
  }),
  z.strictObject({
    kind: z.literal("file"),
    node: FileNodeSchema,
    content: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("text"), text: z.string() }),
      z.strictObject({
        kind: z.literal("unavailable"),
        reason: z.literal("binary-or-unsupported-text-format"),
      }),
    ]),
    ...trashFields,
  }),
  z.strictObject({ kind: z.literal("reference"), node: ReferenceNodeSchema, ...trashFields }),
  z.strictObject({
    kind: z.literal("text"),
    path: z.string(),
    text: z.string(),
    startLine: z.number(),
    endLine: z.number(),
    totalLines: z.number(),
    nextStartLine: z.number().nullable(),
    cutLines: z.array(z.number()),
    ...trashFields,
  }),
  z.strictObject({
    kind: z.literal("binary"),
    path: z.string(),
    size: z.number(),
    ...trashFields,
  }),
]) satisfies z.ZodType<ContentReadWithTrash | LinesReadWithTrash>;

export type ReadAnswer = z.output<typeof ReadAnswerSchema>;

const PositiveIntSchema = z.int().min(1);

export const readAction = defineAction(
  actionFacts("read"),
  {
    input: z
      .strictObject({
        path: z.string(),
        /** Either bound selects lines from the file, including page properties. */
        startLine: PositiveIntSchema.optional(),
        /** Inclusive. */
        endLine: PositiveIntSchema.optional(),
        /** Either byte limit selects lines starting at line 1 by default. */
        maxBytes: PositiveIntSchema.optional(),
        maxLineBytes: PositiveIntSchema.optional(),
      })
      .refine(({ startLine = 1, endLine = startLine }) => endLine >= startLine, {
        path: ["endLine"],
        error: "Enter a line number greater than or equal to `startLine`.",
      }),
    output: ReadAnswerSchema,
  },
  async (
    { path, startLine, endLine, maxBytes, maxLineBytes },
    { folder, nestRoot, trashRetention }: ActionContext,
  ): Promise<ReadAnswer> => {
    // Only check the trash when the client supplies the Nest's top folder.
    const trash = nestRoot === undefined ? null : { nestRoot, retention: trashRetention };
    const hasRange = startLine !== undefined || endLine !== undefined;
    if (!hasRange && maxBytes === undefined && maxLineBytes === undefined) {
      return trash ? readContentOrTrashed(folder, path, trash) : readContent(folder, path);
    }
    // Without a range, an empty file is valid.
    const lines = {
      startLine: hasRange ? (startLine ?? 1) : undefined,
      endLine,
      maxBytes,
      maxLineBytes,
    };
    return trash ? readLinesOrTrashed(folder, path, lines, trash) : readLines(folder, path, lines);
  },
);

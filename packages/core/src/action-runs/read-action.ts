import { z } from "zod";
import type { TrashedMark } from "../content/content-contract.js";
import { NidoPageMetadataSchema } from "../content/page-metadata.js";
import { readContent } from "../content/read.js";
import { readContentOrTrashed, type ContentReadWithTrash } from "../content/trash-read.js";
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

const ReadAnswerSchema = z.discriminatedUnion("kind", [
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
]) satisfies z.ZodType<ContentReadWithTrash>;

export const readAction = defineAction(
  actionFacts("read"),
  { input: z.strictObject({ path: z.string() }), output: ReadAnswerSchema },
  async ({ path }, { folder, nestRoot, trashRetention }: ActionContext) => {
    if (nestRoot === undefined) return readContent(folder, path);
    // Only check the trash when the client supplies the Nest's top folder.
    return readContentOrTrashed(folder, path, { nestRoot, retention: trashRetention });
  },
);

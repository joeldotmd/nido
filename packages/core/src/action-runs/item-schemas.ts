import { z } from "zod";
import type { ItemSummary } from "../content/content-contract.js";
import { NidoPageRoleSchema } from "../content/page-metadata.js";
import { HiddenSchema } from "./entry-schemas.js";

export const ItemIssueSchema = z.strictObject({
  code: z.enum(["invalid-page-metadata", "invalid-reference", "duplicate-id"]),
  message: z.string(),
}) satisfies z.ZodType<ItemSummary["issues"][number]>;

export const ItemSummarySchema = z.strictObject({
  kind: z.enum([
    "page",
    "container",
    "file",
    "reference",
    "symlink",
    "invalid-reference",
    "unsupported",
  ]),
  name: z.string(),
  title: z.string().nullable(),
  path: z.string(),
  id: z.string().nullable(),
  pageRepresentation: z.enum(["page-container", "standalone-markdown"]).optional(),
  collectionLayout: z
    .enum(["list", "table", "board", "calendar", "timeline", "gallery"])
    .optional(),
  role: NidoPageRoleSchema.nullable(),
  size: z.number().nullable(),
  modifiedAt: z.string(),
  createdAt: z.string().nullable(),
  mediaType: z.string().nullable(),
  modes: z.array(z.enum(["page", "collection", "contents", "source", "preview"])),
  preview: z.enum(["image", "svg", "pdf", "audio", "video", "html", "text", "card"]).nullable(),
  canContain: z.boolean(),
  repository: z.strictObject({ kind: z.literal("git") }).nullable(),
  hidden: HiddenSchema,
  issues: z.array(ItemIssueSchema),
}) satisfies z.ZodType<ItemSummary>;

import { z } from "zod";
import type { ItemSummary } from "../content/content-contract.js";
import type { HiddenReason } from "../content/hidden-rules.js";
import { ITEM_TYPES } from "../content/item-types.js";
import type {
  ContainerNode,
  ContentTraversalSummary,
  ContentTreeNode,
  DiscoveryEntry,
  FileNode,
  PageNode,
  ReferenceNode,
} from "../content/types.js";

export const ItemTypesSchema = z.array(z.enum(ITEM_TYPES));

const entryFields = {
  path: z.string(),
  name: z.string(),
  parentPath: z.string().nullable(),
  system: z.boolean(),
};

const nodeFields = {
  ...entryFields,
  repository: z.strictObject({ kind: z.literal("git") }).optional(),
};

export const ContainerNodeSchema = z.strictObject({
  kind: z.literal("container"),
  ...nodeFields,
}) satisfies z.ZodType<ContainerNode>;

export const PageNodeSchema = z.strictObject({
  kind: z.literal("page"),
  ...nodeFields,
  representation: z.enum(["page-container", "standalone-markdown"]),
  pagePath: z.string(),
}) satisfies z.ZodType<PageNode>;

export const FileNodeSchema = z.strictObject({
  kind: z.literal("file"),
  ...nodeFields,
}) satisfies z.ZodType<FileNode>;

export const ReferenceNodeSchema = z.strictObject({
  kind: z.literal("reference"),
  ...nodeFields,
  referenceSchema: z.literal("nido.reference.v1"),
  target: z.strictObject({ id: z.string(), path: z.string().optional() }),
  label: z.string().optional(),
  resolution: z.enum(["unchecked", "resolved", "unresolved"]),
}) satisfies z.ZodType<ReferenceNode>;

export const DiscoveryEntrySchema = z.union([
  ContainerNodeSchema,
  PageNodeSchema,
  FileNodeSchema,
  ReferenceNodeSchema,
  z.strictObject({ entryKind: z.literal("symlink"), ...entryFields }),
  z.strictObject({
    entryKind: z.literal("invalid-reference"),
    ...entryFields,
    error: z.string(),
  }),
  z.strictObject({ entryKind: z.literal("unsupported"), ...entryFields }),
]) satisfies z.ZodType<DiscoveryEntry>;

const HiddenReasonSchema = z.enum([
  "dotfile",
  "pattern",
  "git-ignore",
  "implementation",
]) satisfies z.ZodType<HiddenReason>;

export const HiddenSchema = z.strictObject({
  gitIgnored: z.boolean(),
  revealedBy: HiddenReasonSchema.nullable(),
}) satisfies z.ZodType<ItemSummary["hidden"]>;

export const ContentTreeNodeSchema: z.ZodType<ContentTreeNode> = z.strictObject({
  entry: DiscoveryEntrySchema,
  get children() {
    return z.array(ContentTreeNodeSchema);
  },
  ignored: z.boolean().optional(),
  revealedBy: HiddenReasonSchema.optional(),
});

export const ContentTraversalSummarySchema = z.strictObject({
  emittedEntries: z.number(),
  hiddenIgnoredEntries: z.number(),
  shownIgnoredEntries: z.number(),
  hiddenRepositoryInternals: z.number(),
  prunedRepositories: z.number(),
  truncatedByDepth: z.boolean(),
  truncatedByEntries: z.boolean(),
  maxDepth: z.number(),
  maxEntries: z.number(),
}) satisfies z.ZodType<ContentTraversalSummary>;

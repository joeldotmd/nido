import { z } from "zod";
import { isValidUuidv7 } from "../utils/id.js";

export const CatalogEntryKindSchema = z.enum(["page", "container", "file", "reference", "symlink"]);

export const CatalogEntrySchema = z.object({
  path: z.string().min(1),
  kind: CatalogEntryKindSchema,
  status: z.enum(["present", "missing"]).default("present"),
  id: z.string().refine(isValidUuidv7, "Expected UUIDv7").optional(),
  objectKey: z.string().min(1).optional(),
  revision: z.string().min(1).optional(),
});

export const CatalogIndexSchema = z.object({
  schema: z.literal("nido.reconciliation-index.v1"),
  generatedAt: z.string().datetime({ offset: true }),
  entries: z.array(CatalogEntrySchema),
});

export const CatalogEventTypeSchema = z.enum([
  "created",
  "updated",
  "moved",
  "deleted",
  "reappeared",
  "identity-conflict",
  "repair",
]);

export const CatalogEventSchema = z.object({
  schema: z.literal("nido.content-event.v1"),
  eventId: z.string().refine(isValidUuidv7, "Expected UUIDv7"),
  timestamp: z.string().datetime({ offset: true }),
  type: CatalogEventTypeSchema,
  kind: CatalogEntryKindSchema.optional(),
  id: z.string().refine(isValidUuidv7, "Expected UUIDv7").optional(),
  path: z.string().min(1).optional(),
  fromPath: z.string().min(1).optional(),
  confidence: z.enum(["confirmed", "observed", "probable"]),
  source: z.enum(["daemon", "startup", "periodic", "on-demand", "nido-operation"]),
  message: z.string().min(1).optional(),
});

export const CatalogFindingSchema = z.object({
  code: z.enum(["identity-conflict", "invalid-page-metadata", "invalid-content-identity"]),
  path: z.string().min(1).optional(),
  id: z.string().optional(),
  message: z.string().min(1),
});

/** What a record's item is. A Page's ID is kept in a record only when its frontmatter can't hold it. */
export const ItemIdentityKindSchema = z.enum([
  "page",
  "file",
  "container",
  "symlink",
  "reference",
  "unsupported",
]);

/**
 * Store IDs in `.nido/content/<id>.json` when items can't carry them, including Markdown in nested
 * Git repositories or with unsafe frontmatter.
 */
export const ItemIdentityRecordSchema = z.object({
  schema: z.literal("nido.item-identity.v1"),
  id: z.string().refine(isValidUuidv7, "Expected UUIDv7"),
  kind: ItemIdentityKindSchema,
  path: z.string().min(1),
  status: z.enum(["active", "missing"]),
});

export type CatalogEntryKind = z.infer<typeof CatalogEntryKindSchema>;
export type CatalogEntry = z.infer<typeof CatalogEntrySchema>;
export type CatalogIndex = z.infer<typeof CatalogIndexSchema>;
export type CatalogEvent = z.infer<typeof CatalogEventSchema>;
export type CatalogEventType = z.infer<typeof CatalogEventTypeSchema>;
export type CatalogFinding = z.infer<typeof CatalogFindingSchema>;
export type ItemIdentityKind = z.infer<typeof ItemIdentityKindSchema>;
export type ItemIdentityRecord = z.infer<typeof ItemIdentityRecordSchema>;

export type CatalogSource = CatalogEvent["source"];

export type CatalogRefreshResult = {
  initialized: boolean;
  events: CatalogEvent[];
  findings: CatalogFinding[];
  index: CatalogIndex;
  /** Set when this refresh moved the Nest's old ID records into one store. */
  migration?: {
    id: string;
    /** Nest-relative path of the migration's audit file. */
    auditPath: string;
    /** Nest-relative path of the folder that holds a copy of every old file, ending in `/`. */
    archivePath: string;
    /** How many old records it moved. */
    records: number;
  };
  /** Set when this refresh repaired ID records that had lost their item. */
  repair?: {
    /** Records that followed their item's earlier moves to it. */
    reconnected: number;
    /** Records marked missing, since their item is gone or can't be told apart. */
    markedMissing: number;
  };
};

export type ContentHistoryQuery = {
  id?: string;
  path?: string;
  limit?: number;
};

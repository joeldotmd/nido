import { posix } from "node:path";
import { z } from "zod";
import { isValidUuidv7 } from "../utils/id.js";
import {
  ItemIdentityRecordSchema,
  type ItemIdentityKind,
  type ItemIdentityRecord,
} from "./catalog-types.js";

/**
 * The old record layout, read until every Nest is migrated. File and folder records lived in
 * `.nido/content/` and the other kinds in `.nido/content/items/`. Old records are told apart by
 * folder and fields, never by guessing: anything else fails to parse.
 */
export const OLD_ITEM_RECORDS_RELATIVE_DIR = posix.join(".nido", "content", "items");

const uuidv7 = z.string().refine(isValidUuidv7, "Expected UUIDv7");
const oldStatus = z.enum(["active", "missing"]).optional();

/** A file or folder record directly in `.nido/content/`. */
export const OldContentRecordSchema = z.object({
  schema: z.literal("nido.content.v1"),
  id: uuidv7,
  kind: z.enum(["file", "container"]),
  path: z.string().min(1),
  status: oldStatus,
});

/** A record in `.nido/content/items/`. */
export const OldItemRecordSchema = z.object({
  schema: z.literal("nido.item-identity.v1"),
  id: uuidv7,
  kind: z.enum(["markdown", "symlink", "reference", "invalid-reference", "unsupported"]),
  path: z.string().min(1),
  status: oldStatus,
});

export type OldContentRecord = z.infer<typeof OldContentRecordSchema>;
export type OldItemRecord = z.infer<typeof OldItemRecordSchema>;

const NEW_KIND_OF_OLD_ITEM_KIND: Record<OldItemRecord["kind"], ItemIdentityKind> = {
  markdown: "page",
  symlink: "symlink",
  reference: "reference",
  // Nothing reads the difference, and a reference that breaks and gets fixed keeps one kind.
  "invalid-reference": "reference",
  unsupported: "unsupported",
};

/** An old record in the new shape. A left-out `status` is `active`, as both old schemas read it. */
export function fromOldRecord(record: OldContentRecord | OldItemRecord): ItemIdentityRecord {
  return {
    schema: "nido.item-identity.v1",
    id: record.id,
    kind:
      record.schema === "nido.content.v1" ? record.kind : NEW_KIND_OF_OLD_ITEM_KIND[record.kind],
    path: record.path,
    status: record.status ?? "active",
  };
}

/** A record directly in `.nido/content/`: the new shape, or an old file or folder record. */
export const TopLevelRecordSchema = z.union([
  ItemIdentityRecordSchema,
  OldContentRecordSchema.transform(fromOldRecord),
]);

/** A record in `.nido/content/items/`, in the new shape. */
export const OldItemLayoutRecordSchema = OldItemRecordSchema.transform(fromOldRecord);

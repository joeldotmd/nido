import { join, posix } from "node:path";
import { z } from "zod";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import {
  CONTENT_IDENTITY_RELATIVE_DIR,
  IDENTITY_RECORDS_VERSION_RELATIVE_PATH,
  loadIdentityRecordFiles,
  markIdentityRecordsChanged,
  saveIdentityRecordFile,
  type CatalogStateFileSystem,
} from "./catalog-state.js";
import {
  ItemIdentityRecordSchema,
  type CatalogEntryKind,
  type ItemIdentityKind,
  type ItemIdentityRecord,
} from "./catalog-types.js";
import { ItemIdentityError } from "./types.js";

/** Used only to detect records that older versions stored in `.nido/content/items/`. */
const OLD_ITEM_RECORDS_RELATIVE_DIR = posix.join(CONTENT_IDENTITY_RELATIVE_DIR, "items");

/**
 * Pass the Nest’s display name when a lookup spans multiple Nests. The reader may have a different
 * Nest open.
 */
export function oldIdRecordsError(nestName?: string): ItemIdentityError {
  return new ItemIdentityError(
    "old-id-records",
    nestName === undefined
      ? "This Nest’s item ID records use an old format. Run `nido catalog refresh` in this Nest with an older version of Nido."
      : `The item ID records in “${nestName}” use an old format. Run \`nido catalog refresh\` in that Nest with an older version of Nido.`,
  );
}

/** Checks whether Core rejected the Nest’s item ID records because they use the old layout. */
export function isOldIdRecordsError(error: unknown): error is ItemIdentityError {
  return error instanceof ItemIdentityError && error.code === "old-id-records";
}

const RecordFileSchema = z.unknown().transform((value) => {
  if (z.object({ schema: z.literal("nido.content.v1") }).safeParse(value).success) {
    throw oldIdRecordsError();
  }
  return ItemIdentityRecordSchema.parse(value);
});

/** The catalog entry kind a record is for, or null for an entry the catalog leaves out. */
export function recordEntryKind(kind: ItemIdentityKind): CatalogEntryKind | null {
  // Unsupported entries aren't cataloged; listings read their record directly.
  return kind === "unsupported" ? null : kind;
}

/**
 * Includes missing records.
 *
 * Reject the old layout before returning any records. Skipping old records could give existing
 * items new IDs.
 */
export async function loadIdentityRecords(
  nestRoot: string,
  fs: Pick<FileSystem, "stat" | "readdir" | "readText"> = nodeFileSystem,
): Promise<ItemIdentityRecord[]> {
  const oldItems = join(nestRoot, OLD_ITEM_RECORDS_RELATIVE_DIR);
  if (
    (await fs.stat(oldItems))?.kind === "directory" &&
    (await fs.readdir(oldItems)).some((name) => name.endsWith(".json"))
  ) {
    throw oldIdRecordsError();
  }
  return loadIdentityRecordFiles(nestRoot, CONTENT_IDENTITY_RELATIVE_DIR, RecordFileSchema, fs);
}

/** Match both path and kind so a replacement of another kind can't inherit the ID. */
export function activeRecordsFor(
  records: ItemIdentityRecord[],
  path: string,
  kind: ItemIdentityKind,
): ItemIdentityRecord[] {
  return records.filter(
    (record) => record.status === "active" && record.path === path && record.kind === kind,
  );
}

/** Whether a record for a path other than `path` already has `id`. */
export function isIdTaken(records: ItemIdentityRecord[], id: string, path: string): boolean {
  return records.some((record) => record.id === id && record.path !== path);
}

/**
 * Changes whenever any process writes or removes a record, so a caller can keep an ID map until
 * then. The folder’s modification time also catches record files added or removed manually.
 */
export async function identityRecordsStamp(
  nestRoot: string,
  fs: Required<Pick<FileSystem, "describe">> & Pick<FileSystem, "readText"> = nodeFileSystem,
): Promise<string> {
  const versionPath = join(nestRoot, IDENTITY_RECORDS_VERSION_RELATIVE_PATH);
  const version = (await fs.describe(versionPath)) ? await fs.readText(versionPath) : null;
  const folder = await fs.describe(join(nestRoot, CONTENT_IDENTITY_RELATIVE_DIR));
  return [version, folder?.mtimeMs ?? null].join(":");
}

/** Writes `record` as `.nido/content/<id>.json`. */
export async function saveItemIdentityRecord(
  nestRoot: string,
  record: ItemIdentityRecord,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<void> {
  await saveIdentityRecordFile(
    nestRoot,
    CONTENT_IDENTITY_RELATIVE_DIR,
    ItemIdentityRecordSchema.parse(record),
    fs,
  );
}

/** Remove `.nido/content/<id>.json` if it exists. */
export async function removeItemIdentityRecord(
  nestRoot: string,
  id: string,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<void> {
  const path = join(nestRoot, CONTENT_IDENTITY_RELATIVE_DIR, `${id}.json`);
  const stat = await fs.stat(path);
  if (!stat) return;
  if (stat.kind !== "file") throw new Error(`Content identity record is not a file: "${path}"`);
  await fs.remove(path);
  await markIdentityRecordsChanged(nestRoot, fs);
}

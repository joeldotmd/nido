import { join } from "node:path";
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
import {
  OLD_ITEM_RECORDS_RELATIVE_DIR,
  OldItemLayoutRecordSchema,
  TopLevelRecordSchema,
} from "./item-identity-old-layout.js";

/** The catalog entry kind a record is for, or null for an entry the catalog leaves out. */
export function recordEntryKind(kind: ItemIdentityKind): CatalogEntryKind | null {
  // Unsupported entries aren't cataloged; listings read their record directly.
  return kind === "unsupported" ? null : kind;
}

/**
 * Includes missing records. Until a Nest is migrated, records in both old layouts are read in the
 * new shape. When an ID is in both folders, `.nido/content/` wins over `items/`.
 */
export async function loadIdentityRecords(
  nestRoot: string,
  fs: Pick<FileSystem, "stat" | "readdir" | "readText"> = nodeFileSystem,
): Promise<ItemIdentityRecord[]> {
  const records = await loadIdentityRecordFiles(
    nestRoot,
    CONTENT_IDENTITY_RELATIVE_DIR,
    TopLevelRecordSchema,
    fs,
  );
  const ids = new Set(records.map((record) => record.id));
  const oldItems = await loadIdentityRecordFiles(
    nestRoot,
    OLD_ITEM_RECORDS_RELATIVE_DIR,
    OldItemLayoutRecordSchema,
    fs,
  );
  return [...records, ...oldItems.filter((record) => !ids.has(record.id))];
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
 * then. The folders' times also catch a record changed manually; `.nido/content/items/` counts
 * until the Nest is migrated.
 */
export async function identityRecordsStamp(
  nestRoot: string,
  fs: Required<Pick<FileSystem, "describe">> & Pick<FileSystem, "readText"> = nodeFileSystem,
): Promise<string> {
  const versionPath = join(nestRoot, IDENTITY_RECORDS_VERSION_RELATIVE_PATH);
  const version = (await fs.describe(versionPath)) ? await fs.readText(versionPath) : null;
  const times = await Promise.all(
    [CONTENT_IDENTITY_RELATIVE_DIR, OLD_ITEM_RECORDS_RELATIVE_DIR].map(
      async (dir) => (await fs.describe(join(nestRoot, dir)))?.mtimeMs ?? null,
    ),
  );
  return [version, ...times].join(":");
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

/**
 * Remove the record from `.nido/content/items/` too, so an old copy can't come back after the
 * record is replaced or moves to another Nest.
 */
export async function removeItemIdentityRecord(
  nestRoot: string,
  id: string,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<void> {
  let removed = false;
  for (const dir of [CONTENT_IDENTITY_RELATIVE_DIR, OLD_ITEM_RECORDS_RELATIVE_DIR]) {
    const path = join(nestRoot, dir, `${id}.json`);
    const stat = await fs.stat(path);
    if (!stat) continue;
    if (stat.kind !== "file") throw new Error(`Content identity record is not a file: "${path}"`);
    await fs.remove(path);
    removed = true;
  }
  if (removed) await markIdentityRecordsChanged(nestRoot, fs);
}

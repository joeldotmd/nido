/**
 * Moves a Nest's old ID records into one store, under the catalog lock. Old files are archived
 * before they're rewritten, and `.nido/content/items/` moves into the archive only after its
 * records are copied up. Each step checks the disk first, so the next refresh finishes a stopped
 * run, and the audit file is written last to say it finished. Old and new records share file
 * names, so a stat can't tell them apart: reading the records is skipped only when the format
 * marker matches their version and there's no `items/` folder or unfinished run. A matching
 * version is enough for old records written since, because every Nido that writes
 * `nido.content.v1` records gives the records a new version after each one.
 */

import { join, posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import {
  CONTENT_IDENTITY_RELATIVE_DIR,
  IDENTITY_RECORDS_VERSION_RELATIVE_PATH,
  ensureManagedDirectory,
  markIdentityRecordsChanged,
  type CatalogStateFileSystem,
} from "./catalog-state.js";
import { recordClashText } from "./catalog-finding-text.js";
import {
  ItemIdentityRecordSchema,
  type CatalogFinding,
  type CatalogRefreshResult,
  type ItemIdentityRecord,
} from "./catalog-types.js";
import {
  OLD_ITEM_RECORDS_RELATIVE_DIR,
  OldContentRecordSchema,
  OldItemRecordSchema,
  fromOldRecord,
  type OldContentRecord,
  type OldItemRecord,
} from "./item-identity-old-layout.js";

export const MIGRATIONS_RELATIVE_DIR = posix.join(".nido", "audit", "migrations");
/** Written once a Nest's records in `.nido/content/` are known to be in the new shape. */
export const FORMAT_MARKER_RELATIVE_PATH = posix.join(CONTENT_IDENTITY_RELATIVE_DIR, "format");

/** The marker's text: the format, then the records-version the records were checked at. */
const formatMarkerText = (version: string | null) =>
  `nido.item-identity.v1\n${version === null ? "" : `${version}\n`}`;

/** What a finished migration moved, for the refresh to report. */
export type ItemIdentityMigrationSummary = NonNullable<CatalogRefreshResult["migration"]>;

export type ItemIdentityMigrationResult =
  | { status: "nothing-to-do" }
  | { status: "migrated"; summary: ItemIdentityMigrationSummary }
  /** One ID has different records in both folders; nothing was written. */
  | { status: "clash"; findings: CatalogFinding[] }
  /** A record changed while the migration ran; the next refresh carries on. */
  | { status: "unfinished" };

export type ItemIdentityMigrationOptions = {
  fs: CatalogStateFileSystem;
  now: () => Date;
  idFactory: () => string;
  /** The version of the Nido app that runs it, for the audit file; null when not known. */
  nidoVersion?: string;
};

type OldFile<T> = { name: string; text: string; record: T };

type Loaded = {
  /** `nido.content.v1` files directly in `.nido/content/`. */
  oldContent: OldFile<OldContentRecord>[];
  /** Every new-shape record directly in `.nido/content/`, by file name. */
  current: Map<string, ItemIdentityRecord>;
  /** The files in `.nido/content/items/`, or null when there is no such folder. */
  oldItems: OldFile<OldItemRecord>[] | null;
};

async function jsonFileNames(fs: CatalogStateFileSystem, dir: string): Promise<string[] | null> {
  const stat = await fs.stat(dir);
  if (!stat) return null;
  if (stat.kind !== "directory") throw new Error(`Not a directory: "${dir}"`);
  return (await fs.readdir(dir)).filter((name) => name.endsWith(".json")).sort();
}

async function readRecordFile(fs: CatalogStateFileSystem, path: string): Promise<string> {
  const stat = await fs.stat(path);
  if (stat?.kind !== "file") throw new Error(`Content identity record is not a file: "${path}"`);
  return fs.readText(path);
}

/** Reads both folders as they are, keeping each old file's text. */
async function load(nestRoot: string, fs: CatalogStateFileSystem): Promise<Loaded> {
  const contentDir = join(nestRoot, CONTENT_IDENTITY_RELATIVE_DIR);
  const loaded: Loaded = { oldContent: [], current: new Map(), oldItems: null };
  for (const name of (await jsonFileNames(fs, contentDir)) ?? []) {
    const text = await readRecordFile(fs, join(contentDir, name));
    const value: unknown = JSON.parse(text);
    if (
      typeof value === "object" &&
      value &&
      "schema" in value &&
      value.schema === "nido.content.v1"
    ) {
      loaded.oldContent.push({ name, text, record: OldContentRecordSchema.parse(value) });
    } else {
      loaded.current.set(name, ItemIdentityRecordSchema.parse(value));
    }
  }
  const itemsDir = join(nestRoot, OLD_ITEM_RECORDS_RELATIVE_DIR);
  const itemNames = await jsonFileNames(fs, itemsDir);
  if (itemNames) {
    loaded.oldItems = [];
    for (const name of itemNames) {
      const text = await readRecordFile(fs, join(itemsDir, name));
      loaded.oldItems.push({ name, text, record: OldItemRecordSchema.parse(JSON.parse(text)) });
    }
  }
  return loaded;
}

/** An unfinished migration's ID: a folder in `.nido/audit/migrations/` with no audit file. */
async function unfinishedMigration(
  nestRoot: string,
  fs: CatalogStateFileSystem,
): Promise<string | null> {
  const dir = join(nestRoot, MIGRATIONS_RELATIVE_DIR);
  if ((await fs.stat(dir))?.kind !== "directory") return null;
  const names = new Set(await fs.readdir(dir));
  for (const name of [...names].sort()) {
    if (name.endsWith(".json") || names.has(`${name}.json`)) continue;
    if ((await fs.stat(join(dir, name)))?.kind === "directory") return name;
  }
  return null;
}

/** A small file's text, or null when it isn't there. */
async function readIfFile(fs: CatalogStateFileSystem, path: string): Promise<string | null> {
  return (await fs.stat(path))?.kind === "file" ? fs.readText(path) : null;
}

const recordsVersion = (nestRoot: string, fs: CatalogStateFileSystem) =>
  readIfFile(fs, join(nestRoot, IDENTITY_RECORDS_VERSION_RELATIVE_PATH));

/** A matching version alone can't rule out old files or a migration that stopped. */
async function knownInNewFormat(nestRoot: string, fs: CatalogStateFileSystem): Promise<boolean> {
  return (
    (await readIfFile(fs, join(nestRoot, FORMAT_MARKER_RELATIVE_PATH))) ===
      formatMarkerText(await recordsVersion(nestRoot, fs)) &&
    !(await fs.stat(join(nestRoot, OLD_ITEM_RECORDS_RELATIVE_DIR))) &&
    !(await unfinishedMigration(nestRoot, fs))
  );
}

/** Writes the format marker for the records checked at `version`, if the Nest has records. */
async function markNewFormat(
  nestRoot: string,
  fs: CatalogStateFileSystem,
  version: string | null,
): Promise<void> {
  if ((await fs.stat(join(nestRoot, CONTENT_IDENTITY_RELATIVE_DIR)))?.kind !== "directory") return;
  const marker = join(nestRoot, FORMAT_MARKER_RELATIVE_PATH);
  const text = formatMarkerText(version);
  if ((await readIfFile(fs, marker)) !== text) await writeTextAtomic(fs, marker, text);
}

const recordText = (record: ItemIdentityRecord) => `${JSON.stringify(record, null, 2)}\n`;

/**
 * A converted record with the same ID and kind wins even if a later refresh moved it or marked it
 * missing.
 */
function superseded(loaded: Loaded, record: OldItemRecord): boolean {
  return loaded.current.get(`${record.id}.json`)?.kind === fromOldRecord(record).kind;
}

/** Report conflicting records across folders, excluding superseded copies. */
function clashes(loaded: Loaded): CatalogFinding[] {
  const byId = new Map<string, ItemIdentityRecord[]>();
  const add = (record: ItemIdentityRecord) =>
    byId.set(record.id, [...(byId.get(record.id) ?? []), record]);
  for (const { record } of loaded.oldContent) add(fromOldRecord(record));
  for (const record of loaded.current.values()) add(record);
  const itemIds = new Set<string>();
  for (const { record } of loaded.oldItems ?? []) {
    if (superseded(loaded, record)) continue;
    add(fromOldRecord(record));
    itemIds.add(record.id);
  }
  return [...itemIds]
    .filter((id) => byId.get(id)!.some((record) => !isDeepStrictEqual(record, byId.get(id)![0])))
    .map((id) => ({ code: "identity-conflict", id, message: recordClashText(id) }));
}

/** Copies each old file into the archive's `content/` folder, unless it's there already. */
async function archiveOldContent(
  nestRoot: string,
  archive: string,
  loaded: Loaded,
  fs: CatalogStateFileSystem,
): Promise<void> {
  if (loaded.oldContent.length === 0) return;
  const dir = await ensureManagedDirectory(fs, nestRoot, posix.join(archive, "content"));
  for (const { name, text } of loaded.oldContent) {
    if (!(await fs.stat(join(dir, name)))) await writeTextAtomic(fs, join(dir, name), text);
  }
}

/** Rewrites each old file in place in the new shape, if it still holds what was read. */
async function rewriteOldContent(
  nestRoot: string,
  loaded: Loaded,
  fs: CatalogStateFileSystem,
): Promise<void> {
  for (const { name, text, record } of loaded.oldContent) {
    const path = join(nestRoot, CONTENT_IDENTITY_RELATIVE_DIR, name);
    if ((await fs.stat(path))?.kind !== "file" || (await fs.readText(path)) !== text) continue;
    await writeTextAtomic(fs, path, recordText(fromOldRecord(record)));
  }
}

/** Writes each old item record to `.nido/content/<id>.json`, unless a copy is there already. */
async function copyOldItemsUp(
  nestRoot: string,
  loaded: Loaded,
  fs: CatalogStateFileSystem,
): Promise<void> {
  for (const { record } of loaded.oldItems ?? []) {
    if (superseded(loaded, record)) continue;
    const converted = fromOldRecord(record);
    await writeTextAtomic(
      fs,
      join(nestRoot, CONTENT_IDENTITY_RELATIVE_DIR, `${converted.id}.json`),
      recordText(converted),
    );
  }
}

/** Whether every old record read before now has an equal new record, or a newer copy of it. */
function verified(before: Loaded, after: Loaded): boolean {
  if (after.oldContent.length > 0) return false;
  const has = (name: string, record: ItemIdentityRecord) =>
    isDeepStrictEqual(after.current.get(name), record);
  return (
    before.oldContent.every(({ name, record }) => has(name, fromOldRecord(record))) &&
    (before.oldItems ?? []).every(({ record }) => superseded(after, record))
  );
}

/** Counts the archived records, by old schema and kind, and those that left out `status`. */
async function archivedCounts(
  nestRoot: string,
  archive: string,
  fs: CatalogStateFileSystem,
): Promise<{
  records: Record<string, Record<string, number>>;
  total: number;
  withoutStatus: number;
}> {
  const records: Record<string, Record<string, number>> = {};
  let total = 0;
  let withoutStatus = 0;
  const folders = [
    { folder: "content", store: "nido.content.v1", schema: OldContentRecordSchema },
    { folder: "items", store: "items", schema: OldItemRecordSchema },
  ] as const;
  for (const { folder, store, schema } of folders) {
    const dir = join(nestRoot, archive, folder);
    for (const name of (await jsonFileNames(fs, dir)) ?? []) {
      const record = schema.parse(JSON.parse(await fs.readText(join(dir, name))));
      const counts = (records[store] ??= {});
      counts[record.kind] = (counts[record.kind] ?? 0) + 1;
      total += 1;
      if (record.status === undefined) withoutStatus += 1;
    }
  }
  return { records, total, withoutStatus };
}

/**
 * Runs or finishes the migration. The caller must hold the catalog lock. On an ID clash this
 * writes nothing and returns findings, and the Nest keeps working because reads handle both
 * layouts.
 */
export async function migrateItemIdentityRecords(
  nestRoot: string,
  options: ItemIdentityMigrationOptions,
): Promise<ItemIdentityMigrationResult> {
  const { fs } = options;
  if (await knownInNewFormat(nestRoot, fs)) return { status: "nothing-to-do" };
  // Read before the records, so a record saved while they're read gets them checked again.
  const checkedVersion = await recordsVersion(nestRoot, fs);
  const loaded = await load(nestRoot, fs);
  const unfinished = await unfinishedMigration(nestRoot, fs);
  if (!unfinished && loaded.oldContent.length === 0 && !loaded.oldItems) {
    await markNewFormat(nestRoot, fs, checkedVersion);
    return { status: "nothing-to-do" };
  }

  const findings = clashes(loaded);
  if (findings.length > 0) return { status: "clash", findings };

  const id = unfinished ?? options.idFactory();
  const archive = posix.join(MIGRATIONS_RELATIVE_DIR, id);
  await ensureManagedDirectory(fs, nestRoot, archive);
  await archiveOldContent(nestRoot, archive, loaded, fs);
  await rewriteOldContent(nestRoot, loaded, fs);
  await copyOldItemsUp(nestRoot, loaded, fs);
  if (!verified(loaded, await load(nestRoot, fs))) {
    await markIdentityRecordsChanged(nestRoot, fs);
    return { status: "unfinished" };
  }

  if (loaded.oldItems) {
    await fs.rename(
      join(nestRoot, OLD_ITEM_RECORDS_RELATIVE_DIR),
      join(nestRoot, archive, "items"),
    );
  }

  const counts = await archivedCounts(nestRoot, archive, fs);
  const auditPath = `${archive}.json`;
  const archivePath = `${archive}/`;
  const audit = {
    schema: "nido.migration-audit.v1",
    id,
    migration: "item-identity-records-to-one-store",
    completedAt: options.now().toISOString(),
    nidoVersion: options.nidoVersion ?? null,
    archive: archivePath,
    records: counts.records,
    defaultedStatus: counts.withoutStatus,
  };
  await writeTextAtomic(fs, join(nestRoot, auditPath), `${JSON.stringify(audit, null, 2)}\n`);
  // A record another process saved during the run leaves the marker out, so the next refresh
  // checks again.
  const savedMeanwhile = (await recordsVersion(nestRoot, fs)) !== checkedVersion;
  await markIdentityRecordsChanged(nestRoot, fs);
  if (!savedMeanwhile) await markNewFormat(nestRoot, fs, await recordsVersion(nestRoot, fs));
  return { status: "migrated", summary: { id, auditPath, archivePath, records: counts.total } };
}

import { join, posix } from "node:path";
import { z } from "zod";
import type { FileSystem } from "../filesystem/filesystem.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { isProcessAlive } from "../filesystem/process-liveness.js";
import { NotRegularFileError, readRecordText } from "../filesystem/regular-file.js";
import { createId } from "../utils/id.js";
import {
  CATALOG_RELATIVE_DIR,
  CatalogLockSchema,
  catalogIndexReadPath,
  ensureCatalogLocation,
  readCatalogLockHolder,
} from "./catalog-location.js";
import {
  CatalogEventSchema,
  CatalogIndexSchema,
  type ContentHistoryQuery,
  type CatalogEvent,
  type CatalogIndex,
} from "./catalog-types.js";

export const INDEX_RELATIVE_PATH = posix.join(CATALOG_RELATIVE_DIR, "index.json");
export const HISTORY_RELATIVE_PATH = posix.join(".nido", "audit", "content", "events.jsonl");
export const CONTENT_IDENTITY_RELATIVE_DIR = posix.join(".nido", "content");
/** A new ID after every identity record written or removed. */
export const IDENTITY_RECORDS_VERSION_RELATIVE_PATH = posix.join(
  CONTENT_IDENTITY_RELATIVE_DIR,
  "records-version",
);
const PENDING_RELATIVE_PATH = posix.join(CATALOG_RELATIVE_DIR, "pending.json");
const LOCK_RELATIVE_PATH = posix.join(CATALOG_RELATIVE_DIR, "lock.json");

const PendingCatalogSchema = z.object({
  schema: z.literal("nido.reconciliation-pending.v1"),
  index: CatalogIndexSchema,
  events: z.array(CatalogEventSchema),
});

export type CatalogStateFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "writeText" | "mkdir" | "rename" | "remove" | "readdir"
> &
  Pick<Partial<FileSystem>, "writeTextExclusive" | "appendText" | "readRegularText">;

async function ensureDirectory(fs: CatalogStateFileSystem, path: string): Promise<void> {
  const existing = await fs.stat(path);
  if (!existing) {
    await fs.mkdir(path);
    return;
  }
  if (existing.kind !== "directory") {
    throw new Error(`Nido managed state path is not a directory: "${path}"`);
  }
}

/** Creates `relativeDir`, which starts with `.nido`, one folder at a time; a non-folder in the way throws. */
export async function ensureManagedDirectory(
  fs: CatalogStateFileSystem,
  nestRoot: string,
  relativeDir: string,
): Promise<string> {
  const nidoPath = join(nestRoot, ".nido");
  const nidoStat = await fs.stat(nidoPath);
  if (!nidoStat || nidoStat.kind !== "directory") {
    throw new Error(`Cataloging requires a directory-backed Nest .nido: "${nestRoot}"`);
  }

  let current = nidoPath;
  for (const segment of relativeDir.split("/").filter(Boolean).slice(1)) {
    current = join(current, segment);
    await ensureDirectory(fs, current);
  }
  return current;
}

/** Another process held the catalog lock for longer than the wait allows. */
export class CatalogBusyError extends Error {
  constructor(nestRoot: string) {
    super(`The catalog is busy for Nest: "${nestRoot}"`);
    this.name = "CatalogBusyError";
  }
}

function isAlreadyExists(error: unknown): boolean {
  return fileErrorCode(error) === "EEXIST";
}

export function catalogLockPath(nestRoot: string): string {
  return join(nestRoot, LOCK_RELATIVE_PATH);
}

export async function acquireCatalogLock(
  nestRoot: string,
  fs: CatalogStateFileSystem = nodeFileSystem,
  timeoutMs = 5000,
): Promise<() => Promise<void>> {
  if (!fs.writeTextExclusive) {
    throw new Error("Catalog locking requires exclusive file creation support");
  }
  const lockPath = join(nestRoot, LOCK_RELATIVE_PATH);
  const token = createId();
  const started = Date.now();
  const payload = `${JSON.stringify({ token, pid: process.pid, startedAt: new Date().toISOString() })}\n`;

  while (Date.now() - started <= timeoutMs) {
    // An older Nest's catalog folder is moved first; while its own lock is held, wait.
    if ((await ensureCatalogLocation(nestRoot, fs)) === "busy") {
      await new Promise((resolve) => setTimeout(resolve, 25));
      continue;
    }
    await ensureManagedDirectory(fs, nestRoot, posix.dirname(LOCK_RELATIVE_PATH));
    try {
      await fs.writeTextExclusive(lockPath, payload);
      return async () => {
        try {
          const text = await readRecordText(fs, lockPath);
          if (text === null) return;
          const current = CatalogLockSchema.parse(JSON.parse(text));
          if (current.token === token) await fs.remove(lockPath);
        } catch {
          // Missing/replaced lock is not ours to remove.
        }
      };
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
      const holderPid = await readCatalogLockHolder(fs, lockPath);
      if (holderPid === undefined) {
        await fs.remove(lockPath).catch(() => undefined);
        continue;
      }
      if (!isProcessAlive(holderPid)) {
        await fs.remove(lockPath);
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  throw new CatalogBusyError(nestRoot);
}

export async function loadCatalogIndex(
  nestRoot: string,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<CatalogIndex | null> {
  const path = await catalogIndexReadPath(nestRoot, fs);
  const stat = await fs.stat(path);
  if (!stat) return null;
  if (stat.kind !== "file") throw new Error(`Catalog index is not a file: "${path}"`);
  return CatalogIndexSchema.parse(JSON.parse(await fs.readText(path)));
}

export async function saveCatalogIndex(
  nestRoot: string,
  index: CatalogIndex,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<void> {
  CatalogIndexSchema.parse(index);
  await ensureManagedDirectory(fs, nestRoot, posix.dirname(INDEX_RELATIVE_PATH));
  await writeTextAtomic(
    fs,
    join(nestRoot, INDEX_RELATIVE_PATH),
    `${JSON.stringify(index, null, 2)}\n`,
  );
}

export async function appendContentHistory(
  nestRoot: string,
  events: CatalogEvent[],
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<void> {
  if (events.length === 0) return;
  for (const event of events) CatalogEventSchema.parse(event);
  await ensureManagedDirectory(fs, nestRoot, posix.dirname(HISTORY_RELATIVE_PATH));
  const historyPath = join(nestRoot, HISTORY_RELATIVE_PATH);
  // Checked before writing as well as on open, since Windows can't refuse a symlink on open.
  const entry = await fs.stat(historyPath);
  if (entry && entry.kind !== "file") throw new NotRegularFileError(historyPath);
  const payload = events.map((event) => JSON.stringify(event)).join("\n") + "\n";
  if (fs.appendText) {
    await fs.appendText(historyPath, payload);
    return;
  }
  const existing = entry ? await fs.readText(historyPath) : "";
  await writeTextAtomic(fs, historyPath, `${existing}${payload}`);
}

async function historyEventIds(nestRoot: string, fs: CatalogStateFileSystem): Promise<Set<string>> {
  const history = await readRecordText(fs, join(nestRoot, HISTORY_RELATIVE_PATH));
  if (history === null) return new Set();
  return new Set(
    history
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((line) => CatalogEventSchema.parse(JSON.parse(line)).eventId),
  );
}

/** Stage the index and history together so the next refresh can finish an interrupted write. */
export async function commitCatalogState(
  nestRoot: string,
  index: CatalogIndex,
  events: CatalogEvent[],
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<void> {
  await ensureManagedDirectory(fs, nestRoot, posix.dirname(PENDING_RELATIVE_PATH));
  const pendingPath = join(nestRoot, PENDING_RELATIVE_PATH);
  const pending = PendingCatalogSchema.parse({
    schema: "nido.reconciliation-pending.v1",
    index,
    events,
  });
  await writeTextAtomic(fs, pendingPath, `${JSON.stringify(pending, null, 2)}\n`);
  await saveCatalogIndex(nestRoot, index, fs);
  await appendContentHistory(nestRoot, events, fs);
  await fs.remove(pendingPath);
}

export async function recoverPendingCatalogState(
  nestRoot: string,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<boolean> {
  const pendingPath = join(nestRoot, PENDING_RELATIVE_PATH);
  const stat = await fs.stat(pendingPath);
  if (!stat) return false;
  if (stat.kind !== "file")
    throw new Error(`Pending catalog state is not a file: "${pendingPath}"`);
  const pending = PendingCatalogSchema.parse(JSON.parse(await fs.readText(pendingPath)));
  await saveCatalogIndex(nestRoot, pending.index, fs);
  const existingIds = await historyEventIds(nestRoot, fs);
  const missing = pending.events.filter((event) => !existingIds.has(event.eventId));
  await appendContentHistory(nestRoot, missing, fs);
  await fs.remove(pendingPath);
  return true;
}

/** Every event in the Nest's content history, oldest first. */
export async function readAllContentHistory(
  nestRoot: string,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<CatalogEvent[]> {
  const historyPath = join(nestRoot, HISTORY_RELATIVE_PATH);
  const stat = await fs.stat(historyPath);
  if (!stat) return [];
  if (stat.kind !== "file") throw new Error(`Content history is not a file: "${historyPath}"`);
  return (await fs.readText(historyPath))
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => CatalogEventSchema.parse(JSON.parse(line)));
}

export async function readContentHistory(
  nestRoot: string,
  query: ContentHistoryQuery = {},
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<CatalogEvent[]> {
  const events = (await readAllContentHistory(nestRoot, fs))
    .filter((event) => !query.id || event.id === query.id)
    .filter((event) => !query.path || event.path === query.path || event.fromPath === query.path);
  const limit = Math.max(1, Math.min(query.limit ?? 100, 1000));
  return events.slice(-limit);
}

function confirmedPathLineage(
  events: CatalogEvent[],
  currentPath: string,
  limit: number,
): CatalogEvent[] {
  let activePath = currentPath;
  const selected: CatalogEvent[] = [];

  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    if (event.path !== activePath) continue;
    selected.push(event);

    if (event.type === "created") break;
    if (event.type === "moved" && event.fromPath && event.confidence === "confirmed") {
      activePath = event.fromPath;
    }
  }

  return selected.reverse().slice(-limit);
}

export async function readResolvedContentHistory(
  nestRoot: string,
  path: string,
  limit = 100,
  fs: CatalogStateFileSystem = nodeFileSystem,
): Promise<CatalogEvent[]> {
  const safeLimit = Math.max(1, Math.min(limit, 1000));
  const index = await loadCatalogIndex(nestRoot, fs);
  const present = index?.entries.find((entry) => entry.path === path && entry.status === "present");
  const missing = index?.entries.find((entry) => entry.path === path && entry.status === "missing");
  if (present?.id) return readContentHistory(nestRoot, { id: present.id, limit: safeLimit }, fs);
  if (present) {
    const all = await readContentHistory(nestRoot, { limit: 1000 }, fs);
    return confirmedPathLineage(all, path, safeLimit);
  }
  if (missing?.id) return readContentHistory(nestRoot, { id: missing.id, limit: safeLimit }, fs);
  if (missing) {
    const all = await readContentHistory(nestRoot, { limit: 1000 }, fs);
    return confirmedPathLineage(all, path, safeLimit);
  }
  return readContentHistory(nestRoot, { path, limit: safeLimit }, fs);
}

/** Reads every `*.json` record directly in `relativeDir`, parsed with `schema`. */
export async function loadIdentityRecordFiles<T>(
  nestRoot: string,
  relativeDir: string,
  schema: z.ZodType<T>,
  fs: Pick<FileSystem, "stat" | "readdir" | "readText">,
): Promise<T[]> {
  const dir = join(nestRoot, relativeDir);
  const stat = await fs.stat(dir);
  if (!stat) return [];
  if (stat.kind !== "directory")
    throw new Error(`Content identity store is not a directory: "${dir}"`);

  const names = await fs.readdir(dir);
  const records: T[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith(".json")) continue;
    const path = join(dir, name);
    const child = await fs.stat(path);
    if (!child || child.kind !== "file") {
      throw new Error(`Content identity record is not a file: "${path}"`);
    }
    records.push(schema.parse(JSON.parse(await fs.readText(path))));
  }
  return records;
}

/** Writes one record as `<id>.json` in `relativeDir`, creating the folder when needed. */
export async function saveIdentityRecordFile(
  nestRoot: string,
  relativeDir: string,
  record: { id: string },
  fs: CatalogStateFileSystem,
): Promise<void> {
  await ensureManagedDirectory(fs, nestRoot, relativeDir);
  const path = join(nestRoot, relativeDir, `${record.id}.json`);
  await writeTextAtomic(fs, path, `${JSON.stringify(record, null, 2)}\n`);
  await markIdentityRecordsChanged(nestRoot, fs);
}

/**
 * Call this after the write, so a reader that sees the old version saw no part of it. The version
 * is a fresh ID, not a counter, so two writers need no lock. If the process stops between the two
 * writes, only the folders' times show the change.
 */
export async function markIdentityRecordsChanged(
  nestRoot: string,
  fs: CatalogStateFileSystem,
): Promise<void> {
  await writeTextAtomic(fs, join(nestRoot, IDENTITY_RECORDS_VERSION_RELATIVE_PATH), createId());
}

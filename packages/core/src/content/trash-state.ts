import { join, posix } from "node:path";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { fileErrorCode, NO_HARD_LINKS } from "../filesystem/file-errors.js";
import type { FileSystem } from "../filesystem/filesystem.js";
import { isNidoTempName, nidoTempName } from "../filesystem/nest-exclusions.js";
import {
  currentProcessIdentity,
  isProcessRunning,
  type ProcessIdentity,
} from "../filesystem/process-liveness.js";
import { readRecordText } from "../filesystem/regular-file.js";
import { createId, isValidUuidv7 } from "../utils/id.js";
import type { DeletedItem } from "./block-move/forget-deleted-pages.js";
import type { CatalogItemsFileSystem } from "./catalog-items.js";
import {
  ensureManagedDirectory,
  ensureUntrackedDirectory,
  type CatalogStateFileSystem,
} from "./catalog-state.js";
import { releaseChange } from "./change-runner.js";
import type { TrashListItem } from "./content-contract.js";
import {
  TrashAuditRecordSchema,
  TrashEntrySchema,
  type TrashAuditRecord,
  type TrashEntry,
} from "./trash-types.js";

export const TRASH_RELATIVE_DIR = posix.join(".nido", "trash");
export const TRASH_AUDIT_RELATIVE_DIR = posix.join(".nido", "audit", "trash");

/**
 * An interrupted move can leave a record without an item. Wait an hour before cleanup to avoid
 * racing active moves.
 */
export const TRASH_LEFTOVER_AGE_MS = 60 * 60 * 1000;

const ENTRY_RECORD = "entry.json";
const ENTRY_ITEM = "item";

/** The file system calls the trash makes. */
export type TrashFileSystem = CatalogItemsFileSystem &
  CatalogStateFileSystem &
  Required<
    Pick<
      FileSystem,
      "mkdirExclusive" | "removeFile" | "removeDirectory" | "writeTextExclusive" | "linkExclusive"
    >
  >;

/** The trash folder: not made yet, a real folder, or a file or symlink in its place. */
export async function trashFolderState(
  fs: TrashFileSystem,
  nestRoot: string,
): Promise<"missing" | "folder" | "damaged"> {
  const found = await fs.stat(join(nestRoot, TRASH_RELATIVE_DIR));
  if (!found) return "missing";
  return found.kind === "directory" ? "folder" : "damaged";
}

/** Create the trash folder and its `.gitignore` if missing. */
export function ensureTrashFolder(fs: TrashFileSystem, nestRoot: string): Promise<string> {
  return ensureUntrackedDirectory(fs, nestRoot, TRASH_RELATIVE_DIR);
}

/** An entry's folder, its record and the folder that holds its item. */
export function entryPaths(trashFolder: string, id: string) {
  const folder = join(trashFolder, id);
  return { folder, record: join(folder, ENTRY_RECORD), item: join(folder, ENTRY_ITEM) };
}

/** Throws `EEXIST` when the entry's folder is already there, and never writes into it. */
export async function createEntry(
  fs: TrashFileSystem,
  trashFolder: string,
  entry: TrashEntry,
): Promise<void> {
  const paths = entryPaths(trashFolder, entry.id);
  await fs.mkdirExclusive(paths.folder);
  try {
    await fs.mkdirExclusive(paths.item);
    await writeTextAtomic(fs, paths.record, `${JSON.stringify(entry, null, 2)}\n`);
  } catch (error) {
    await removeEmptyEntry(fs, paths.folder);
    throw error;
  }
}

/**
 * Remove only what Nido left in an entry with no item, and the lock of a delete that stopped.
 * Anything else stays, and a folder that still holds something is never removed.
 */
export async function removeEmptyEntry(fs: TrashFileSystem, folder: string): Promise<void> {
  const ignore = () => undefined;
  if ((await fs.stat(join(folder, ENTRY_RECORD)))?.kind === "file") {
    await fs.removeFile(join(folder, ENTRY_RECORD)).catch(ignore);
  }
  for (const name of await fs.readdir(folder).catch(() => [])) {
    if (isNidoTempName(name)) await fs.removeFile(join(folder, name)).catch(ignore);
  }
  const held = await readClaimLock(fs, folder);
  if (held && (await isStaleLock(fs, folder, held))) {
    await fs.removeFile(join(folder, CLAIM_LOCK)).catch(ignore);
  }
  if ((await fs.stat(join(folder, ENTRY_ITEM)))?.kind === "directory") {
    await fs.removeDirectory(join(folder, ENTRY_ITEM)).catch(ignore);
  }
  await fs.removeDirectory(folder).catch(ignore);
}

/** The entry's record, or null when it's missing, not a regular file, or can't be read. */
async function readEntryRecord(
  fs: TrashFileSystem,
  folder: string,
  id: string,
): Promise<TrashEntry | null> {
  try {
    const text = await readRecordText(fs, join(folder, ENTRY_RECORD));
    if (text === null) return null;
    const parsed = TrashEntrySchema.safeParse(JSON.parse(text));
    return parsed.success && parsed.data.id === id ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * A delete claims its entry by creating this lock, which only one process can do, so of two
 * deletes at once only one removes and counts the item. Renaming the item can't decide that alone:
 * on Windows, a rename through a handle opened earlier follows the item into the other delete's
 * folder. Create the lock before the claim folder and remove it after, so recovery can tell an
 * abandoned claim. The lock holds the process's start time because a PID can be reused.
 */
const CLAIM_LOCK = "deleting.json";
const CLAIM = /^deleting-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

type ClaimLock = ProcessIdentity & { claim: string };

/** Whether `value` is a claim's lock: a numeric `pid`, a string or null `startedAt`, a claim ID. */
function isClaimLock(value: unknown): value is ClaimLock {
  return (
    typeof value === "object" &&
    value !== null &&
    "pid" in value &&
    typeof value.pid === "number" &&
    "startedAt" in value &&
    (value.startedAt === null || typeof value.startedAt === "string") &&
    "claim" in value &&
    typeof value.claim === "string"
  );
}

/**
 * Null means no lock. A null `lock` field means the contents are invalid or still being written.
 */
async function readClaimLock(
  fs: TrashFileSystem,
  folder: string,
): Promise<{ text: string; lock: ClaimLock | null } | null> {
  let text: string | null;
  try {
    text = await readRecordText(fs, join(folder, CLAIM_LOCK));
  } catch {
    return { text: "", lock: null };
  }
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return { text, lock: isClaimLock(parsed) ? parsed : null };
  } catch {
    return { text, lock: null };
  }
}

/**
 * A drive without hard links, such as FAT or exFAT, gets the lock file before its text. Give an
 * unreadable lock this long to be finished.
 */
const LOCK_WRITE_MS = 10_000;

/** Whether the lock read as `held` no longer stops another delete from taking it over. */
async function isStaleLock(
  fs: TrashFileSystem,
  folder: string,
  held: { lock: ClaimLock | null },
): Promise<boolean> {
  if (held.lock) return !(await isProcessRunning(held.lock));
  const changed = (await fs.describe(join(folder, CLAIM_LOCK)))?.mtimeMs;
  return changed === undefined || Date.now() - changed > LOCK_WRITE_MS;
}

/**
 * Publish a complete lock by hard link, refusing collisions with EEXIST. Where links are
 * unavailable, write exclusively in place and clean up failed writes.
 */
async function placeLock(
  fs: TrashFileSystem,
  temp: string,
  path: string,
  text: string,
): Promise<void> {
  try {
    await fs.linkExclusive(temp, path);
    return;
  } catch (error) {
    if (!NO_HARD_LINKS.has(fileErrorCode(error))) throw error;
  }
  try {
    await fs.writeTextExclusive(path, text);
  } catch (error) {
    const code = fileErrorCode(error);
    if (code !== "EEXIST" && code !== "ENOENT") await fs.removeFile(path).catch(() => undefined);
    throw error;
  }
}

/**
 * Returns the new claim's ID, or null when a delete that's still running holds the lock or the
 * entry is gone. Takes over a lock whose process stopped, and an unreadable one too old to be
 * still being written.
 */
async function takeClaimLock(fs: TrashFileSystem, folder: string): Promise<string | null> {
  const claim = createId();
  const text = `${JSON.stringify({ ...(await currentProcessIdentity()), claim })}\n`;
  const path = join(folder, CLAIM_LOCK);
  const temp = nidoTempName(path, createId());
  try {
    await fs.writeTextExclusive(temp, text);
  } catch (error) {
    await fs.removeFile(temp).catch(() => undefined);
    if (fileErrorCode(error) === "ENOENT") return null;
    throw error;
  }
  try {
    // Twice: once more after taking over a lock left by a process that stopped.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await placeLock(fs, temp, path, text);
        return claim;
      } catch (error) {
        const code = fileErrorCode(error);
        if (code === "ENOENT") return null;
        if (code !== "EEXIST") throw error;
      }
      const held = await readClaimLock(fs, folder);
      if (held === null) continue;
      if (!(await isStaleLock(fs, folder, held))) return null;
      // Remove only the lock that was read, not one another delete has taken over since.
      if ((await readClaimLock(fs, folder))?.text === held.text) {
        await fs.removeFile(path).catch(() => undefined);
      }
    }
    return null;
  } finally {
    await fs.removeFile(temp).catch(() => undefined);
  }
}

/**
 * Move a stopped delete's item back under `item/` so the entry lists again and Delete or Restore
 * can finish with it. A running delete's claim is left alone.
 */
async function returnStoppedClaims(fs: TrashFileSystem, folder: string): Promise<void> {
  const ignore = () => undefined;
  const claims = (await fs.readdir(folder).catch(() => [])).filter((name) => CLAIM.test(name));
  if (claims.length === 0) return;
  // Read after the folders: a lock is written before its claim's folder and removed after it.
  const held = await readClaimLock(fs, folder);
  const running = held?.lock && (await isProcessRunning(held.lock)) ? held.lock.claim : null;
  for (const name of claims) {
    if (name === `deleting-${running}`) continue;
    const claim = join(folder, name);
    if ((await fs.stat(claim))?.kind !== "directory") continue;
    if ((await fs.stat(join(folder, ENTRY_ITEM)))?.kind !== "directory") continue;
    for (const inner of await fs.readdir(claim).catch(() => [])) {
      await fs.rename(join(claim, inner), join(folder, ENTRY_ITEM, inner)).catch(ignore);
    }
    await fs.removeDirectory(claim).catch(ignore);
  }
}

/**
 * Puts back a stopped delete's item first. No `item` folder, or nothing in it, is `empty`.
 * Anything but a folder in its place is `unusable`.
 */
async function entryItem(
  fs: TrashFileSystem,
  folder: string,
): Promise<
  | {
      status: "item";
      name: string;
      kind: "directory" | "file" | "symlink" | "other";
      size?: number;
    }
  | { status: "empty" | "unusable" }
> {
  await returnStoppedClaims(fs, folder);
  const item = join(folder, ENTRY_ITEM);
  const found = await fs.stat(item);
  if (!found) return { status: "empty" };
  if (found.kind !== "directory") return { status: "unusable" };
  // Another delete can remove the entry between the stat and this read.
  const names = (await readdirIfThere(fs, item)).filter((name) => !isNidoTempName(name)).sort();
  const name = names[0];
  if (name === undefined) return { status: "empty" };
  const details = await fs.describe(join(item, name));
  if (!details) return { status: "empty" };
  const size = details.size === undefined ? undefined : Number(details.size);
  return { status: "item", name, kind: details.kind, size };
}

/** The names in folder `path`; none when it's gone. */
async function readdirIfThere(fs: TrashFileSystem, path: string): Promise<string[]> {
  try {
    return await fs.readdir(path);
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return [];
    throw error;
  }
}

/** One entry's record and item, as `readTrashEntry` reads them. */
export type TrashEntryRead = {
  /**
   * Null when the record can't be read or doesn't fit the item: its `name` isn't the item's name,
   * or its `path` doesn't end in it. The entry then counts as damaged.
   */
  record: TrashEntry | null;
  /** What's in its `item` folder; null when nothing is, or `item` isn't a folder. */
  item: { name: string; kind: "directory" | "file" | "symlink" | "other"; size?: number } | null;
};

/**
 * Only a real folder named by an ID is read as an entry; anything else holds nothing. Reading
 * first puts back the item of a delete that stopped, the only write a trash read makes.
 */
export function readTrashEntry(
  fs: TrashFileSystem,
  trashFolder: string,
  id: string,
): Promise<TrashEntryRead> {
  return retryWhileInUse(() => readEntryOnce(fs, trashFolder, id));
}

async function readEntryOnce(
  fs: TrashFileSystem,
  trashFolder: string,
  id: string,
): Promise<TrashEntryRead> {
  const folder = join(trashFolder, id);
  if (!isValidUuidv7(id) || (await fs.stat(folder))?.kind !== "directory") {
    return { record: null, item: null };
  }
  const found = await entryItem(fs, folder);
  if (found.status !== "item") return { record: null, item: null };
  const { name, kind, size } = found;
  const record = await readEntryRecord(fs, folder, id);
  const fits =
    record !== null &&
    record.name === name &&
    (record.path === name || record.path.endsWith(`/${name}`));
  return { record: fits ? record : null, item: { name, kind, size } };
}

/** The trash's entry folders, by ID: real folders named by an ID. */
async function entryFolders(
  fs: TrashFileSystem,
  trashFolder: string,
): Promise<{ id: string; folder: string }[]> {
  const entries: { id: string; folder: string }[] = [];
  for (const id of await fs.readdir(trashFolder)) {
    if (!isValidUuidv7(id)) continue;
    const folder = join(trashFolder, id);
    const found = await retryWhileInUse(() => fs.stat(folder));
    if (found?.kind === "directory") entries.push({ id, folder });
  }
  return entries;
}

/**
 * List entries with items newest first. Show missing or mismatched records as damaged under the
 * item's actual name.
 */
export async function readTrashRows(
  fs: TrashFileSystem,
  trashFolder: string,
): Promise<TrashListItem[]> {
  const rows: TrashListItem[] = [];
  for (const { id } of await entryFolders(fs, trashFolder)) {
    const { record: entry, item } = await readTrashEntry(fs, trashFolder, id);
    if (!item) continue;
    if (entry) {
      const { name, path, kind, role, chat, trashedAt, size, items, pages, projects } = entry;
      rows.push({
        id,
        name,
        path,
        kind,
        role,
        chat,
        trashedAt,
        expiresAt: null,
        size,
        items,
        pages,
        projects,
        damaged: false,
      });
      continue;
    }
    const isFolder = item.kind === "directory";
    rows.push({
      id,
      name: item.name,
      path: null,
      kind: isFolder ? "container" : "file",
      role: null,
      chat: null,
      trashedAt: null,
      expiresAt: null,
      size: isFolder ? null : (item.size ?? null),
      items: null,
      pages: 0,
      projects: 0,
      damaged: true,
    });
  }
  // Newest first; damaged entries have no time, so they go last, newest ID first.
  return rows.sort(
    (a, b) => (b.trashedAt ?? "").localeCompare(a.trashedAt ?? "") || b.id.localeCompare(a.id),
  );
}

/**
 * Sweep only old entries without items. Use folder modification time when the record is
 * unreadable.
 */
export async function sweepTrashLeftovers(
  fs: TrashFileSystem,
  trashFolder: string,
  now: Date,
  maxAgeMs = TRASH_LEFTOVER_AGE_MS,
): Promise<void> {
  for (const { id, folder } of await entryFolders(fs, trashFolder)) {
    if ((await entryItem(fs, folder)).status !== "empty") continue;
    const entry = await readEntryRecord(fs, folder, id);
    const since = entry ? Date.parse(entry.trashedAt) : (await fs.describe(folder))?.mtimeMs;
    if (since === undefined || now.getTime() - since <= maxAgeMs) continue;
    await removeEmptyEntry(fs, folder);
  }
}

/**
 * Only emptying trash clears unusable entries with a file or link replacing `item/`. Never follow
 * entry symlinks.
 */
export async function removeUnusableEntries(
  fs: TrashFileSystem,
  trashFolder: string,
): Promise<void> {
  for (const { folder } of await entryFolders(fs, trashFolder)) {
    if ((await entryItem(fs, folder)).status === "unusable") await fs.remove(folder);
  }
}

const auditPath = (folder: string, id: string) => join(folder, `${id}.json`);

/** Writes the entry's audit record, making `.nido/audit/trash` when needed. */
export async function writeTrashAudit(
  fs: TrashFileSystem,
  nestRoot: string,
  record: TrashAuditRecord,
): Promise<void> {
  const folder = await ensureManagedDirectory(fs, nestRoot, TRASH_AUDIT_RELATIVE_DIR);
  await writeTextAtomic(fs, auditPath(folder, record.id), `${JSON.stringify(record, null, 2)}\n`);
}

/** How an entry ended, for its audit record. */
export type TrashAuditEnd = Pick<
  TrashAuditRecord,
  "outcome" | "endedAt" | "restoredTo" | "endedAuthority" | "endedSender"
>;

/** Rebuild missing audits from the entry record. Skip the write if neither record exists. */
export async function endTrashAudit(
  fs: TrashFileSystem,
  nestRoot: string,
  id: string,
  entry: TrashEntry | null,
  end: TrashAuditEnd,
): Promise<void> {
  const existing = await readTrashAudit(fs, join(nestRoot, TRASH_AUDIT_RELATIVE_DIR), id);
  if (existing) {
    await writeTrashAudit(fs, nestRoot, { ...existing, ...end });
    return;
  }
  if (!entry) return;
  await writeTrashAudit(fs, nestRoot, {
    schema: "nido.trash-audit.v1",
    id,
    principal: "local-owner",
    authority: entry.authority,
    // The trash entry keeps the original authority but has no copy of the sender.
    sender: null,
    path: entry.path,
    kind: entry.kind,
    size: entry.size,
    items: entry.items,
    trashedAt: entry.trashedAt,
    runner: null,
    ...end,
  });
}

/** Clears the trash record's runner once the entire Replace operation ends. */
export async function releaseTrashAudit(
  fs: TrashFileSystem,
  nestRoot: string,
  id: string,
): Promise<void> {
  try {
    const record = await readTrashAudit(fs, join(nestRoot, TRASH_AUDIT_RELATIVE_DIR), id);
    if (record?.runner) await writeTrashAudit(fs, nestRoot, { ...record, runner: null });
  } catch {
    // Other processes may see the change as running until this process exits.
  } finally {
    releaseChange(id);
  }
}

/** The entry's audit record, or null when it's missing or can't be read. */
async function readTrashAudit(
  fs: TrashFileSystem,
  folder: string,
  id: string,
): Promise<TrashAuditRecord | null> {
  try {
    const text = await readRecordText(fs, auditPath(folder, id));
    if (text === null) return null;
    const parsed = TrashAuditRecordSchema.safeParse(JSON.parse(text));
    return parsed.success && parsed.data.id === id ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Claim the item by ID, never by a path from its record, so of two calls at once only one deletes
 * and counts it. The other gets `gone`, as it does for a restored item. A failed audit write never
 * stops or undoes the delete. `forget` clears what undo keeps of the item's pages, and runs before
 * the removal; if it fails, nothing is deleted. If removal fails partway, what's left goes back
 * under its name and the same call again finishes it. If the process stops, the next read of the
 * entry puts the item back.
 */
export async function removeTrashEntry(
  fs: TrashFileSystem,
  nestRoot: string,
  id: string,
  entry: TrashEntry | null,
  end: TrashAuditEnd,
  forget: (item: DeletedItem) => Promise<void>,
): Promise<"removed" | "gone"> {
  const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
  const { item } = await readTrashEntry(fs, trashFolder, id);
  if (!item) return "gone";
  const paths = entryPaths(trashFolder, id);
  const named = join(paths.item, item.name);
  const claimId = await retryWhileInUse(() => takeClaimLock(fs, paths.folder));
  if (claimId === null) return "gone";
  const release = () => fs.removeFile(join(paths.folder, CLAIM_LOCK)).catch(() => undefined);
  const claim = join(paths.folder, `deleting-${claimId}`);
  const claimed = join(claim, item.name);
  try {
    await retryWhileInUse(() => fs.mkdirExclusive(claim));
    await retryWhileInUse(() => fs.rename(named, claimed));
  } catch (error) {
    await fs.removeDirectory(claim).catch(() => undefined);
    await release();
    if (fileErrorCode(error) === "ENOENT") return "gone";
    throw error;
  }
  await endTrashAudit(fs, nestRoot, id, entry, {
    outcome: "interrupted",
    endedAt: end.endedAt,
    restoredTo: null,
    endedAuthority: end.endedAuthority,
    endedSender: end.endedSender,
  }).catch(() => undefined);
  try {
    await forget({
      absolutePath: claimed,
      path: entry?.path ?? null,
      leftAt: entry === null ? new Date() : new Date(entry.trashedAt),
    });
    await fs.remove(claim);
  } catch (error) {
    await fs.rename(claimed, named).catch(() => undefined);
    await fs.removeDirectory(claim).catch(() => undefined);
    await release();
    throw error;
  }
  try {
    await removeEntryFolder(fs, paths.folder);
  } catch (error) {
    await release();
    throw error;
  }
  await endTrashAudit(fs, nestRoot, id, entry, end).catch(() => undefined);
  return "removed";
}

// The four waits add up to 200ms per step if the error persists.
const IN_USE_TRIES = 5;
const IN_USE_WAIT_MS = 20;
const IN_USE_CODES: ReadonlySet<string | undefined> = new Set([
  "EPERM",
  "EACCES",
  "EBUSY",
  "ENOTEMPTY",
]);

const waitForOthers = (attempt: number) =>
  new Promise<void>((done) => setTimeout(done, IN_USE_WAIT_MS * attempt));

/**
 * Windows can deny access during deletion until the last handle closes. Retrying lets
 * the caller see whether the entry is still there once Windows releases it.
 */
async function retryWhileInUse<T>(step: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step();
    } catch (error) {
      if (attempt === IN_USE_TRIES || !IN_USE_CODES.has(fileErrorCode(error))) throw error;
      await waitForOthers(attempt);
    }
  }
}

/**
 * On Windows a lock file another call still has open stays in the folder after removal returns,
 * so remove the folder again a few times. One still there after that holds no item, and lists
 * skip it.
 */
async function removeEntryFolder(fs: TrashFileSystem, folder: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const stays = await retryWhileInUse(async () => {
      await fs.remove(folder);
      return fs.stat(folder);
    });
    if (!stays || attempt === IN_USE_TRIES) return;
    await waitForOthers(attempt);
  }
}

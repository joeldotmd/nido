import { type ChangeSender } from "./change-sender.js";
import { dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { inspectPathChain, resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { refreshNestCatalog, type CatalogIntent } from "./catalog.js";
import type { TrashRefusal } from "./content-contract.js";
import {
  isOldIdRecordsError,
  loadIdentityRecords,
  saveItemIdentityRecord,
} from "./item-identity-records.js";
import { ProtectedContentPathError, resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { restoredName } from "./page-edit/page-file-restore.js";
import {
  failureReason,
  isInUse,
  listTrashAt,
  moveToTrash,
  pathChainReason,
  pathChainRefusal,
  TRASH_DAMAGED_FIX,
} from "./trash.js";
import {
  endTrashAudit,
  entryPaths,
  readTrashEntry,
  releaseTrashAudit,
  removeEmptyEntry,
  trashFolderState,
  TRASH_RELATIVE_DIR,
  type TrashFileSystem,
} from "./trash-state.js";
import { writeRestoreRecord } from "./trash-restore-record.js";
import { restoreNameTakenText } from "./trash-text.js";
import { snapshotDigestAt } from "./transfer-snapshot.js";
import {
  TrashError,
  type TrashErrorCode,
  type RecordedTrashRestore,
  type TrashEntry,
  type TrashRestoreResult,
} from "./trash-types.js";
import type { TransferAuthority } from "./transfer-types.js";
import { ContentInspectError } from "./types.js";
import { createId } from "../utils/id.js";

export type RestoreFromTrashOptions = {
  /** Use `local-api` for API requests and `local-cli` for the CLI command. */
  authority: TransferAuthority;
  sender?: ChangeSender;
  /**
   * What to do when the item's name is taken: come back beside the other as "name (restored)",
   * or move the other to trash first. Without it, a taken name is refused with `name-taken`.
   */
  ifTaken?: "keep-both" | "replace";
  /**
   * Check whether this Nest-relative path still holds the item the user agreed to replace. If the
   * check fails, return `name-taken` before moving anything to trash.
   */
  stillAsked?: (path: string) => boolean;
  fs?: TrashFileSystem;
  now?: () => Date;
  /**
   * The path as the person typed it, for the sentence that refuses a path outside the Nest. The
   * CLI passes it, since it hands Core an absolute path; without it, the path from the Nest's top.
   */
  typedPath?: string;
  /**
   * The journal of the upload asking, absolute, when an upload puts back an item its Replace
   * moved to trash: that upload's own places don't count as in use.
   */
  uploadJournal?: string | null;
  /**
   * False for an action putting back what it moved to trash itself and couldn't finish: that
   * isn't a change of its own, so it gets no restore record and no ID.
   */
  record?: boolean;
  /**
   * Pass the same array to each restore to collect the catalog updates. Refresh the catalog once
   * with those updates after the batch.
   */
  laterIntents?: CatalogIntent[];
};

/** Names tried beside a taken one: "(restored)" to "(restored 100)". */
const MAX_RESTORED_NAMES = 100;

const cannot = (path: string, reason: string) => `Unable to restore \`${path}\`: ${reason}.`;

/** Keep Core’s restore message and include the path and failure details for clients. */
const refused = (
  code: TrashErrorCode,
  path: string,
  reason: string,
  details: Pick<TrashRefusal, "reason" | "systemCode" | "restoredPath"> = {},
) => new TrashError(code, cannot(path, reason), null, { action: "restore", path, ...details });

const notInTrash = (path: string | null) =>
  new TrashError(
    "not-in-trash",
    `Unable to restore ${path === null ? "the item" : `\`${path}\``}: not found in trash`,
    null,
    { action: "restore", path },
  );

const damagedTrash = (path: string | null) =>
  new TrashError(
    "trash-damaged",
    `${
      path === null
        ? "Unable to restore the item: this Nest's trash folder is damaged."
        : cannot(path, "this Nest's trash folder is damaged")
    }${TRASH_DAMAGED_FIX}`,
    null,
    { action: "restore", path },
  );

/** A file has the name of a folder above the place. */
const notAFolder = (path: string) =>
  refused("not-permitted", path, "part of the path isn't a folder", { reason: "not-a-folder" });

const nameTaken = (path: string) =>
  new TrashError(
    "name-taken",
    `Unable to restore \`${path}\`: ${restoreNameTakenText(path)}`,
    path,
    { action: "restore", path },
  );

/** The step that failed, said when the system gives no reason. */
const FAILED_STEP = {
  folder: "Nido couldn't prepare its original folder",
  rename: "Nido couldn't move it back to its original location",
} as const;

/** The error for a file system error while the item goes back. */
function restoreFailure(path: string, error: unknown, step: keyof typeof FAILED_STEP): TrashError {
  const code = fileErrorCode(error);
  // The entry went between the read and the rename.
  if (code === "ENOENT") return notInTrash(path);
  if (code === "EXDEV") {
    return refused("other-drive", path, "its original location is on another drive");
  }
  const details = { systemCode: code };
  if (code === "EACCES" || code === "EPERM") {
    return refused("not-permitted", path, "you don't have permission", details);
  }
  // Something holds the item or its place open, such as another app on Windows.
  if (code === "EBUSY") {
    return refused("not-permitted", path, "it is being used by another app", details);
  }
  // A file took the name of a folder above the place.
  if (code === "ENOTDIR") return notAFolder(path);
  return refused("failed", path, failureReason(error, FAILED_STEP[step]), {
    ...details,
    ...(step === "folder" && { reason: "original-folder" }),
  });
}

/** EEXIST, or ENOTEMPTY for a folder renamed onto a folder that holds something. */
const isTaken = (error: unknown) => ["EEXIST", "ENOTEMPTY"].includes(fileErrorCode(error) ?? "");

/** A path that leaves the Nest. */
const outsideNest = (path: string) =>
  new ContentInspectError("outside-root", cannot(path, "it's outside this Nest"), {
    action: "restore",
    path,
    reason: "outside-nest",
  });

/**
 * The place, resolved as any path a person typed. A path that leaves the Nest, or is reached
 * through a symlink, is `outside-root`, as `moveToTrash` answers; a file with the name of a folder
 * above it is `not-permitted`.
 */
async function resolvePlace(fs: TrashFileSystem, nestRoot: string, path: string) {
  try {
    return await resolveSafeContentMutationTarget(fs, nestRoot, path);
  } catch (error) {
    if (error instanceof ProtectedContentPathError) throw error;
    // The check reads each folder above the place: EACCES on one is a refusal in plain words.
    if (fileErrorCode(error) !== undefined) throw restoreFailure(path, error, "folder");
    const issue = await inspectPathChain(fs, nestRoot, posix.dirname(path)).catch(() => null);
    if (issue?.kind === "ancestor-not-directory") throw notAFolder(path);
    throw issue
      ? new ContentInspectError("outside-root", cannot(path, pathChainReason(issue)), {
          action: "restore",
          path,
          reason: pathChainRefusal(issue),
        })
      : outsideNest(path);
  }
}

/** The IDs to give back: each one's path when it was trashed, with the old place swapped for the new. */
function restoreIntents(entry: TrashEntry | null, path: string): CatalogIntent[] {
  if (!entry) return [];
  return entry.ids.map(({ id, path: was }) => ({
    type: "restore",
    id,
    path: was === entry.path ? path : `${path}${was.slice(entry.path.length)}`,
  }));
}

/**
 * Reactivate missing ID records at their restored paths before the catalog scans the files.
 * A copied Page can still contain the original Page's ID. Its active record takes precedence.
 */
async function activateRestoredRecords(
  fs: Parameters<typeof saveItemIdentityRecord>[2] & Parameters<typeof loadIdentityRecords>[1],
  nestRoot: string,
  intents: CatalogIntent[],
): Promise<void> {
  const restored = new Map<string, string>();
  for (const intent of intents) if (intent.type === "restore") restored.set(intent.id, intent.path);
  if (restored.size === 0) return;
  for (const record of await loadIdentityRecords(nestRoot, fs)) {
    const path = restored.get(record.id);
    if (path === undefined || record.status !== "missing") continue;
    await saveItemIdentityRecord(nestRoot, { ...record, path, status: "active" }, fs);
  }
}

/**
 * Puts a trashed item back where it was, by one rename, with its IDs: the catalog refresh after it
 * is told where each one is now. Folders above the place that are gone are made again. An entry
 * whose record can't be read comes back to the Nest's top folder under its name. When the name is
 * taken, it refuses with `name-taken` unless `ifTaken` says what to do. The record is checked as
 * any path a person typed: a place in `.nido` or a `.git`, reached through a symlink, or outside
 * the Nest is refused.
 *
 * A file that appears at the place between the last look and the rename is replaced: Node has no
 * rename that refuses an existing file. A folder that holds anything is never replaced.
 */
export async function restoreFromTrash(
  nestRoot: string,
  entryId: string,
  options: RestoreFromTrashOptions,
): Promise<TrashRestoreResult> {
  const { path, beside, replaced } = await restoreTrashEntry(nestRoot, entryId, options);
  return { entryId, path, beside, replaced };
}

/** Restores the entry as `restoreFromTrash` does, with the restore's own ID, to undo it by. */
export async function restoreTrashEntry(
  nestRoot: string,
  entryId: string,
  options: RestoreFromTrashOptions,
): Promise<RecordedTrashRestore> {
  const replacedIds: string[] = [];
  try {
    return await restoreEntry(replacedIds, nestRoot, entryId, options);
  } finally {
    for (const id of replacedIds) {
      await releaseTrashAudit(options.fs ?? nodeFileSystem, nestRoot, id);
    }
  }
}

/** Track replaced items in `replacedIds` so their runners stay set until the restore ends. */
async function restoreEntry(
  replacedIds: string[],
  nestRoot: string,
  entryId: string,
  options: RestoreFromTrashOptions,
): Promise<RecordedTrashRestore> {
  const fs = options.fs ?? nodeFileSystem;
  const now = options.now ?? (() => new Date());

  // 1. The trash folder.
  const state = await trashFolderState(fs, nestRoot);
  if (state === "missing") throw notInTrash(null);
  if (state === "damaged") throw damagedTrash(null);
  const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
  // Check for old records before moving anything. A later error saving IDs wouldn’t reach the
  // caller, so restored items could lose their IDs.
  await loadIdentityRecords(nestRoot, fs).catch((error: unknown) => {
    if (isOldIdRecordsError(error)) throw error;
  });

  // 2. The entry.
  const { record, item } = await readTrashEntry(fs, trashFolder, entryId);
  if (!item) throw notInTrash(null);
  const paths = entryPaths(trashFolder, entryId);
  const from = join(paths.item, item.name);
  const isFolder = item.kind === "directory";

  // 3. The place: the record's path, or the item's name at the Nest's top.
  const wanted = record?.path ?? item.name;
  let place = await resolvePlace(fs, nestRoot, wanted);
  const path = place.relativePath;

  // 4. A move or an upload using it.
  if (await isInUse(nestRoot, place.absolutePath, now(), options.uploadJournal)) {
    throw refused("busy", path, "its original location is being used by another move or upload");
  }

  // 5. The folders above it, made again.
  try {
    await fs.mkdir(dirname(place.absolutePath));
  } catch (error) {
    // EEXIST: a file has the name of a folder above the place.
    if (fileErrorCode(error) === "EEXIST") throw notAFolder(path);
    throw restoreFailure(path, error, "folder");
  }

  const taken = (at: string) =>
    fs.stat(at).catch((error: unknown) => {
      throw restoreFailure(path, error, "rename");
    });

  // 6 and 7. Look at the place, without following a link, and rename the item there.
  let replaced: TrashEntry | null = null;
  let attempt = 0;
  try {
    for (;;) {
      if (attempt > MAX_RESTORED_NAMES) {
        throw refused("no-free-name", path, "every “(restored)” name is taken", {
          restoredPath: restoredName(path, 1, isFolder),
        });
      }
      if (attempt > 0) {
        place = await resolvePlace(fs, nestRoot, restoredName(path, attempt, isFolder));
      }
      if (await taken(place.absolutePath)) {
        if (options.ifTaken === "keep-both") {
          attempt += 1;
          continue;
        }
        if (options.ifTaken !== "replace" || replaced) throw nameTaken(path);
        if (options.stillAsked?.(place.relativePath) === false) throw nameTaken(path);
        // Its errors pass through: nothing is restored.
        replaced = await moveToTrash(nestRoot, place.absolutePath, {
          authority: options.authority,
          sender: options.sender,
          fs,
          now,
          partOfChange: true,
        });
        replacedIds.push(replaced.id);
        if (await taken(place.absolutePath)) throw nameTaken(path);
      }
      try {
        await fs.rename(from, place.absolutePath);
        break;
      } catch (error) {
        if (!isTaken(error)) throw restoreFailure(place.relativePath, error, "rename");
        if (options.ifTaken !== "keep-both") throw nameTaken(path);
        attempt += 1;
      }
    }
  } catch (error) {
    // If the restore failed after moving the existing item to the trash, report its path exactly as
    // the folder listed it. Callers need that spelling to invalidate old references.
    if (replaced && error instanceof TrashError) error.replaced = replaced.path;
    throw error;
  }

  // The item is back. What follows doesn't undo that: a leftover entry has no item, so it isn't
  // listed, and a later move to the trash removes it; the next refresh catches the catalog up.
  await removeEmptyEntry(fs, paths.folder);
  await endTrashAudit(fs, nestRoot, entryId, record, {
    outcome: "restored",
    endedAt: now().toISOString(),
    restoredTo: place.relativePath,
    endedAuthority: options.authority,
    endedSender: options.sender ?? null,
  }).catch(() => undefined);
  const intents = restoreIntents(record, place.relativePath);
  await activateRestoredRecords(fs, nestRoot, intents).catch(() => undefined);
  if (options.laterIntents) options.laterIntents.push(...intents);
  else {
    await refreshNestCatalog(nestRoot, {
      fs,
      source: "nido-operation",
      now,
      intents,
    }).catch(() => undefined);
  }

  // The restore's own record, so it can be undone. One that can't be written doesn't undo the
  // restore: it only can't be undone by its ID.
  let changeId: string | null = null;
  if (options.record !== false) {
    const id = createId();
    const digest = await snapshotDigestAt(nodeFileSystem, place.absolutePath);
    await writeRestoreRecord(fs, nestRoot, {
      schema: "nido.restore-audit.v1",
      id,
      principal: "local-owner",
      authority: options.authority,
      sender: options.sender ?? null,
      entryId,
      path: place.relativePath,
      restoredAt: now().toISOString(),
      digest,
      replacedTrashEntryId: replaced?.id ?? null,
    }).then(
      () => (changeId = id),
      () => undefined,
    );
  }

  return { entryId, path: place.relativePath, beside: attempt > 0, replaced, changeId };
}

/**
 * Puts back an item an action moved to trash and then couldn't finish, such as a Replace whose new
 * item couldn't take its place, as `restoreFromTrash` does. False when it can't come back, such as
 * when something took its place: it stays in the trash, where it can still be restored.
 */
export function putBackFromTrash(
  nestRoot: string,
  entryId: string,
  options: RestoreFromTrashOptions,
): Promise<boolean> {
  return restoreTrashEntry(nestRoot, entryId, { ...options, record: false }).then(
    () => true,
    () => false,
  );
}

/**
 * Restores the item that was at `path`, as `restoreFromTrash` does, with the restore's own ID.
 * When several came from it, the one trashed last comes back. A path that leaves the Nest is
 * refused with `outside-root`.
 */
export async function restoreFromTrashAt(
  nestRoot: string,
  inputPath: string,
  options: RestoreFromTrashOptions,
): Promise<RecordedTrashRestore> {
  const fs = options.fs ?? nodeFileSystem;
  let path: string;
  try {
    path = resolvePathWithinRoot(nestRoot, inputPath).relativePath;
  } catch {
    throw outsideNest(
      options.typedPath ?? relative(nestRoot, resolve(nestRoot, inputPath)).split(sep).join("/"),
    );
  }
  const state = await trashFolderState(fs, nestRoot);
  if (state === "missing") throw notInTrash(path);
  if (state === "damaged") throw damagedTrash(path);
  const [row] = await listTrashAt(nestRoot, path, { fs });
  if (!row) throw notInTrash(path);
  return restoreTrashEntry(nestRoot, row.id, options);
}

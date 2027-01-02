import { type ChangeSender } from "./change-sender.js";
import { join, posix, relative, resolve, sep } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { tallyFolder } from "../filesystem/folder-tally.js";
import { inspectPathChain, resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { createId } from "../utils/id.js";
import { forgetDeletedPages, type KnownMoves } from "./block-move/forget-deleted-pages.js";
import { refreshNestCatalog } from "./catalog.js";
import { claimChange, releaseChange } from "./change-runner.js";
import type { ItemKind } from "./content-contract.js";
import { writeDeleteRecord } from "./delete-record.js";
import { hasGitMarker, repositoryRootBelowNest } from "./git-repository.js";
import { findItemByPath } from "./item-lookup.js";
import { ProtectedContentPathError, resolveSafeContentMutationTarget } from "./mutation-safety.js";
import {
  failureReason,
  isInUse,
  listTrashAt,
  pathChainReason,
  pathChainRefusal,
  TRASH_DAMAGED_FIX,
} from "./trash.js";
import {
  entryPaths,
  readTrashEntry,
  readTrashRows,
  removeTrashEntry,
  removeUnusableEntries,
  sweepTrashLeftovers,
  trashFolderState,
  TRASH_RELATIVE_DIR,
  type TrashEntryRead,
  type TrashFileSystem,
} from "./trash-state.js";
import {
  TrashError,
  type DeleteItemResult,
  type DeletePreview,
  type DeleteRecord,
  type DeleteTrashEntryResult,
  type EmptyTrashResult,
} from "./trash-types.js";
import type { TransferAuthority } from "./transfer-types.js";
import { isShownInTrash, type TrashShow } from "./trash-shows.js";
import { ContentInspectError } from "./types.js";

export type DeleteOptions = {
  /** Use `local-interactive` for a CLI prompt and `local-api` for an API request. */
  authority: TransferAuthority;
  sender?: ChangeSender;
  /** Without explicit confirmation, deletion fails with `not-confirmed` before reading anything. */
  confirmed: boolean | undefined;
  fs?: TrashFileSystem;
  now?: () => Date;
  /**
   * Preserve the typed path for refusal messages when the CLI supplies an absolute path. Defaults
   * to the Nest-relative path.
   */
  typedPath?: string;
};

export type DeleteItemOptions = DeleteOptions & { idFactory?: () => string };

/**
 * Delete only the IDs `describeEmptyTrash` counted, so an item trashed while the question was open
 * stays. With `show`, only what that list's Trash shows goes.
 */
export type EmptyTrashOptions = DeleteOptions & {
  entryIds: readonly string[];
  show?: TrashShow;
  /**
   * Give each removal and the final cleanup separate turns so other changes can run between entries.
   * Without this option, neither waits for other changes in the Nest.
   */
  inTurn?: <T>(task: () => Promise<T>) => Promise<T>;
};

const cannot = (path: string, reason: string) => `Unable to delete \`${path}\`: ${reason}.`;

const notConfirmed = () =>
  new TrashError("not-confirmed", "Unable to delete the item: confirmation is required.", null, {
    action: "delete",
    path: null,
  });

const notInTrash = (path: string | null) =>
  new TrashError(
    "not-in-trash",
    `Unable to delete ${path === null ? "the item" : `\`${path}\``}: not found in trash`,
    null,
    { action: "delete", path },
  );

const damagedTrash = (path: string | null) =>
  new TrashError(
    "trash-damaged",
    `${
      path === null
        ? "Unable to delete the item: this Nest's trash folder is damaged."
        : cannot(path, "this Nest's trash folder is damaged")
    }${TRASH_DAMAGED_FIX}`,
    null,
    { action: "delete", path },
  );

const notFound = (path: string) =>
  new TrashError("not-found", cannot(path, "it was moved or deleted"), null, {
    action: "delete",
    path,
  });

/** The step that failed, said when the system gives no reason. */
const FAILED_STEP = "Nido couldn't delete it";

/** Why a removal failed, in plain words, and the code that goes with it. */
function removalReason(error: unknown): { code: "not-permitted" | "failed"; reason: string } {
  const code = fileErrorCode(error);
  if (code === "EACCES" || code === "EPERM") {
    return { code: "not-permitted", reason: "you don't have the necessary permissions" };
  }
  // Something holds the item open, such as another app on Windows.
  if (code === "EBUSY") return { code: "not-permitted", reason: "it is being used by another app" };
  return { code: "failed", reason: failureReason(error, FAILED_STEP) };
}

/**
 * A failed folder deletion may already have removed some children. A failed file deletion leaves
 * the file intact.
 */
function removalFailure(path: string, error: unknown, isFolder: boolean): TrashError {
  const { code, reason } = removalReason(error);
  return new TrashError(
    code,
    isFolder
      ? `Unable to finish deleting \`${path}\`: ${reason}. Some items may already have been deleted.`
      : cannot(path, reason),
    null,
    {
      action: "delete",
      path,
      systemCode: fileErrorCode(error),
      ...(isFolder && { partial: true }),
    },
  );
}

/**
 * A path that leaves the Nest or goes through a symlink is refused as `outside-root`. `.nido` and
 * `.git` throw `ProtectedContentPathError`.
 */
async function resolveTarget(
  fs: TrashFileSystem,
  nestRoot: string,
  inputPath: string,
  typedPath: string | undefined,
) {
  try {
    return await resolveSafeContentMutationTarget(fs, nestRoot, inputPath);
  } catch (error) {
    if (error instanceof ProtectedContentPathError) throw error;
    let path: string;
    try {
      path = resolvePathWithinRoot(nestRoot, inputPath).relativePath;
    } catch {
      throw new ContentInspectError(
        "outside-root",
        cannot(typedPath ?? inputPath, "it's outside this Nest"),
        { action: "delete", path: typedPath ?? inputPath, reason: "outside-nest" },
      );
    }
    // The check reads each folder above the item: EACCES on one is a refusal in plain words.
    if (fileErrorCode(error) !== undefined) throw removalFailure(path, error, false);
    const parent = path === "." ? "." : posix.dirname(path);
    const issue = await inspectPathChain(fs, resolve(nestRoot), parent).catch(() => null);
    throw new ContentInspectError(
      "outside-root",
      cannot(path, issue ? pathChainReason(issue) : "part of the path isn't a folder"),
      {
        action: "delete",
        path,
        reason: issue ? pathChainRefusal(issue) : "not-a-folder",
      },
    );
  }
}

type Target = {
  path: string;
  absolutePath: string;
  isFolder: boolean;
};

/**
 * Reject missing items, the Nest root, and active transfer or upload paths before making changes.
 */
async function findTarget(
  fs: TrashFileSystem,
  nestRoot: string,
  inputPath: string,
  options: { typedPath?: string; now: Date },
): Promise<Target> {
  const { absolutePath, relativePath: path } = await resolveTarget(
    fs,
    nestRoot,
    inputPath,
    options.typedPath,
  );
  if (path === ".") {
    throw new TrashError(
      "nest-top",
      "Unable to move a Nest to trash. Delete the Nest instead.",
      null,
      { action: "delete", path },
    );
  }
  // A file where a folder above the item should be counts as nothing at the path.
  const found = await fs.stat(absolutePath).catch((error: unknown) => {
    throw removalFailure(path, error, false);
  });
  if (!found) throw notFound(path);
  if (await isInUse(nestRoot, absolutePath, options.now)) {
    throw new TrashError("busy", cannot(path, "it is being used by another move or upload"), null, {
      action: "delete",
      path,
    });
  }
  return { path, absolutePath, isFolder: found.kind === "directory" };
}

/** Which version-history sentence a delete question adds, if any. Never says "Git". */
async function versionHistory(
  fs: TrashFileSystem,
  nestRoot: string,
  /** Where the item is, or was, Nest-relative; null when that isn't known. */
  path: string | null,
  /** The item itself, when it's a folder. */
  folder: string | null,
): Promise<DeletePreview["versionHistory"]> {
  if (folder && (await hasGitMarker(folder, fs))) return "deleted-too";
  if (path === null) return null;
  if (await hasGitMarker(nestRoot, fs)) return "kept";
  return (await repositoryRootBelowNest(nestRoot, path, fs)) ? "kept" : null;
}

/** The kind of something with no kind on record: a folder, or a file. */
const kindOf = (isFolder: boolean): ItemKind => (isFolder ? "container" : "file");

/** The item's kind and ID, as `findItemByPath` gives them; a plain folder or file when it can't. */
async function lookUp(fs: TrashFileSystem, nestRoot: string, target: Target) {
  try {
    const { kind, id } = await findItemByPath(nestRoot, target.path, { fs });
    return { kind, id };
  } catch {
    return { kind: kindOf(target.isFolder), id: null };
  }
}

/**
 * Run deletion checks without writing so callers can refuse before prompting. Include folder
 * counts and applicable version history.
 */
export async function describeDelete(
  nestRoot: string,
  inputPath: string,
  options: { fs?: TrashFileSystem; now?: () => Date; typedPath?: string } = {},
): Promise<DeletePreview> {
  const fs = options.fs ?? nodeFileSystem;
  const now = options.now ?? (() => new Date());
  const target = await findTarget(fs, nestRoot, inputPath, {
    typedPath: options.typedPath,
    now: now(),
  });
  const { kind } = await lookUp(fs, nestRoot, target);
  return {
    path: target.path,
    name: posix.basename(target.path),
    kind,
    items: target.isFolder ? (await tallyFolder(target.absolutePath)).items : null,
    versionHistory: await versionHistory(
      fs,
      nestRoot,
      target.path,
      target.isFolder ? target.absolutePath : null,
    ),
  };
}

/**
 * Refuses without `confirmed: true`, before reading anything. Also refuses the Nest's top,
 * anything in `.nido` or a `.git`, a path through a symlink, and an item a move or upload is using.
 * A symlink goes as a link; its target stays. The delete record says `interrupted` until the item
 * is gone. A folder delete that stops partway leaves the rest where it was, and the same call again
 * finishes it.
 */
export async function deleteItem(
  nestRoot: string,
  inputPath: string,
  options: DeleteItemOptions,
): Promise<DeleteItemResult> {
  if (options.confirmed !== true) throw notConfirmed();
  const fs = options.fs ?? nodeFileSystem;
  const now = options.now ?? (() => new Date());
  const idFactory = options.idFactory ?? createId;

  const target = await findTarget(fs, nestRoot, inputPath, {
    typedPath: options.typedPath,
    now: now(),
  });
  const { path, absolutePath, isFolder } = target;
  const { kind, id: itemId } = await lookUp(fs, nestRoot, target);
  const { items, size } = isFolder
    ? await tallyFolder(absolutePath)
    : { items: null, size: Number((await fs.describe(absolutePath))?.size ?? 0) };

  const id = idFactory();
  const record: DeleteRecord = {
    schema: "nido.delete-record.v1",
    id,
    principal: "local-owner",
    authority: options.authority,
    sender: options.sender ?? null,
    path,
    name: posix.basename(path),
    kind,
    itemId,
    size,
    items,
    startedAt: now().toISOString(),
    outcome: "interrupted",
    endedAt: null,
    runner: await claimChange(id),
  };
  try {
    // Continue the delete even if the audit write fails.
    await writeDeleteRecord(fs, nestRoot, record).catch(() => undefined);
    try {
      await forgetDeletedPages(nestRoot, { absolutePath, path, leftAt: null });
      await fs.remove(absolutePath);
    } catch (error) {
      await writeDeleteRecord(fs, nestRoot, { ...record, runner: null }).catch(() => undefined);
      throw removalFailure(path, error, isFolder);
    }
    await writeDeleteRecord(fs, nestRoot, {
      ...record,
      outcome: "deleted",
      endedAt: now().toISOString(),
      runner: null,
    }).catch(() => undefined);
  } finally {
    releaseChange(id);
  }
  await refreshNestCatalog(nestRoot, { fs, source: "nido-operation", now }).catch(() => undefined);
  return { path, kind, items };
}

/** The trash folder, or the refusal when it's missing or damaged. */
async function trashFolderOf(
  fs: TrashFileSystem,
  nestRoot: string,
  path: string | null,
): Promise<string> {
  const state = await trashFolderState(fs, nestRoot);
  if (state === "missing") throw notInTrash(path);
  if (state === "damaged") throw damagedTrash(path);
  return join(nestRoot, TRASH_RELATIVE_DIR);
}

/**
 * The record's path isn't trusted. Null when it's outside the Nest, in `.nido` or a `.git`, or
 * behind a symlink.
 */
async function recordedPlace(
  fs: TrashFileSystem,
  nestRoot: string,
  read: TrashEntryRead,
): Promise<string | null> {
  if (!read.record) return null;
  try {
    return (await resolveSafeContentMutationTarget(fs, nestRoot, read.record.path)).relativePath;
  } catch {
    return null;
  }
}

/** One entry, read by its ID, with what a delete question and its answer say about it. */
async function readEntry(
  fs: TrashFileSystem,
  nestRoot: string,
  entryId: string,
  at: string | null,
) {
  const trashFolder = await trashFolderOf(fs, nestRoot, at);
  const read = await readTrashEntry(fs, trashFolder, entryId);
  const { item, record } = read;
  if (!item) throw notInTrash(at);
  const isFolder = item.kind === "directory";
  return {
    read,
    record,
    item,
    isFolder,
    itemPath: join(entryPaths(trashFolder, entryId).item, item.name),
    place: await recordedPlace(fs, nestRoot, read),
    name: record?.name ?? item.name,
    kind: record?.kind ?? kindOf(isFolder),
  };
}

/** Damaged entries have no reliable path. Count their contents directly in the trash. */
export async function describeTrashedDelete(
  nestRoot: string,
  entryId: string,
  options: { fs?: TrashFileSystem; typedPath?: string } = {},
): Promise<DeletePreview> {
  const fs = options.fs ?? nodeFileSystem;
  const entry = await readEntry(fs, nestRoot, entryId, options.typedPath ?? null);
  return {
    path: entry.place,
    name: entry.name,
    kind: entry.kind,
    items: entry.record
      ? entry.record.items
      : entry.isFolder
        ? (await tallyFolder(entry.itemPath)).items
        : null,
    // The trash folder is ignored by Git, so a trashed item is tested where it was.
    versionHistory: await versionHistory(
      fs,
      nestRoot,
      entry.place,
      entry.isFolder ? entry.itemPath : null,
    ),
  };
}

/**
 * Refuses without `confirmed: true`, before reading anything. A damaged entry goes too, and one
 * another call deleted or restored meanwhile counts as done. The catalog isn't touched: it
 * recorded the item as deleted when it was trashed.
 */
export async function deleteTrashEntry(
  nestRoot: string,
  entryId: string,
  options: DeleteOptions,
): Promise<DeleteTrashEntryResult> {
  if (options.confirmed !== true) throw notConfirmed();
  const fs = options.fs ?? nodeFileSystem;
  const now = options.now ?? (() => new Date());
  const at = options.typedPath ?? null;
  const entry = await readEntry(fs, nestRoot, entryId, at);
  const path = entry.place ?? entry.name;
  try {
    await removeTrashEntry(
      fs,
      nestRoot,
      entryId,
      entry.record,
      {
        outcome: "deleted",
        endedAt: now().toISOString(),
        restoredTo: null,
        endedAuthority: options.authority,
        endedSender: options.sender ?? null,
      },
      (item) => forgetDeletedPages(nestRoot, item),
    );
  } catch (error) {
    throw removalFailure(at ?? path, error, entry.isFolder);
  }
  return { entryId, path, name: entry.name, kind: entry.kind };
}

/** The path from the Nest's top, or the refusal for one outside it. */
function nestRelative(nestRoot: string, inputPath: string, typedPath?: string): string {
  try {
    return resolvePathWithinRoot(nestRoot, inputPath).relativePath;
  } catch {
    throw new ContentInspectError(
      "outside-root",
      cannot(
        typedPath ?? relative(nestRoot, resolve(nestRoot, inputPath)).split(sep).join("/"),
        "it's outside this Nest",
      ),
    );
  }
}

/** Prefer the latest entry at a reused path. Match damaged entries by name at the Nest root. */
async function entryAt(fs: TrashFileSystem, nestRoot: string, path: string): Promise<string> {
  await trashFolderOf(fs, nestRoot, path);
  const [row] = await listTrashAt(nestRoot, path, { fs });
  if (!row) throw notInTrash(path);
  return row.id;
}

/** `describeTrashedDelete` for the item that was at `inputPath`, with its entry's ID. */
export async function describeTrashedDeleteAt(
  nestRoot: string,
  inputPath: string,
  options: { fs?: TrashFileSystem; typedPath?: string } = {},
): Promise<DeletePreview & { entryId: string }> {
  const fs = options.fs ?? nodeFileSystem;
  const path = nestRelative(nestRoot, inputPath, options.typedPath);
  const entryId = await entryAt(fs, nestRoot, path);
  return { ...(await describeTrashedDelete(nestRoot, entryId, { fs, typedPath: path })), entryId };
}

/** For reused paths, delete the most recently trashed item, matching restore behavior. */
export async function deleteTrashedAt(
  nestRoot: string,
  inputPath: string,
  options: DeleteOptions,
): Promise<DeleteTrashEntryResult> {
  if (options.confirmed !== true) throw notConfirmed();
  const fs = options.fs ?? nodeFileSystem;
  const path = nestRelative(nestRoot, inputPath, options.typedPath);
  const entryId = await entryAt(fs, nestRoot, path);
  return deleteTrashEntry(nestRoot, entryId, { ...options, typedPath: path });
}

const emptyDamaged = () =>
  new TrashError(
    "trash-damaged",
    `Unable to empty trash: this Nest's trash folder is damaged.${TRASH_DAMAGED_FIX}`,
    null,
    { action: "empty", path: null },
  );

/** The rows emptying the trash deletes: every row `show`'s Trash lists, damaged ones too. */
async function rowsToEmpty(fs: TrashFileSystem, trashFolder: string, show: TrashShow) {
  const rows = await readTrashRows(fs, trashFolder);
  return show === "all" ? rows : rows.filter((row) => isShownInTrash(row, show));
}

/**
 * What emptying the trash would delete now, for its question: every row `show`'s Trash lists,
 * damaged ones too. Pass `entryIds` to `emptyTrash` once the person says yes. Refuses a damaged
 * trash folder as `emptyTrash` does. Its only write is putting back a stopped delete's item
 * (`readTrashEntry`).
 */
export async function describeEmptyTrash(
  nestRoot: string,
  options: { fs?: TrashFileSystem; show?: TrashShow } = {},
): Promise<{ items: number; entryIds: string[] }> {
  const fs = options.fs ?? nodeFileSystem;
  const state = await trashFolderState(fs, nestRoot);
  if (state === "missing") return { items: 0, entryIds: [] };
  if (state === "damaged") throw emptyDamaged();
  const rows = await rowsToEmpty(fs, join(nestRoot, TRASH_RELATIVE_DIR), options.show ?? "all");
  return { items: rows.length, entryIds: rows.map((row) => row.id) };
}

/**
 * Refuses without `confirmed: true`, before reading anything. Deletes only the confirmed IDs,
 * oldest first, damaged entries too; one another call removed meanwhile isn't counted. Under "All"
 * it then clears what stopped moves left, which no other list holds. Stops at the first entry it
 * can't delete and says how far it got, so the same call again carries on.
 */
export async function emptyTrash(
  nestRoot: string,
  options: EmptyTrashOptions,
): Promise<EmptyTrashResult> {
  if (options.confirmed !== true) {
    throw new TrashError(
      "not-confirmed",
      "Unable to empty trash: confirmation is required.",
      null,
      {
        action: "empty",
        path: null,
      },
    );
  }
  const fs = options.fs ?? nodeFileSystem;
  const now = options.now ?? (() => new Date());
  const inTurn = options.inTurn ?? ((task) => task());
  const state = await trashFolderState(fs, nestRoot);
  if (state === "missing") return { deleted: 0, stopped: null };
  if (state === "damaged") throw emptyDamaged();
  const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
  const show = options.show ?? "all";
  const confirmed = new Set(options.entryIds);
  const rows = (await rowsToEmpty(fs, trashFolder, show))
    .filter((row) => confirmed.has(row.id))
    .reverse();
  let deleted = 0;
  const known: KnownMoves = new Map();
  for (const row of rows) {
    try {
      const outcome = await inTurn(async () => {
        const { record } = await readTrashEntry(fs, trashFolder, row.id);
        return removeTrashEntry(
          fs,
          nestRoot,
          row.id,
          record,
          {
            outcome: "deleted",
            endedAt: now().toISOString(),
            restoredTo: null,
            endedAuthority: options.authority,
            endedSender: options.sender ?? null,
          },
          (item) => forgetDeletedPages(nestRoot, item, known),
        );
      });
      if (outcome === "removed") deleted += 1;
    } catch (error) {
      const { code, reason } = removalReason(error);
      const before = `Deleted \`${deleted}\` ${deleted === 1 ? "item" : "items"} before stopping.`;
      return {
        deleted,
        stopped: new TrashError(
          code,
          `Unable to finish emptying trash: ${reason}. ${before}`,
          null,
          {
            action: "empty",
            path: row.path ?? row.name,
            systemCode: fileErrorCode(error),
            deleted,
          },
        ),
      };
    }
  }
  if (show === "all") {
    // A move to the trash creates the entry folder before it puts the item inside.
    // Without a separate turn, cleanup could remove the folder before the item arrives.
    // All requested items are gone by now. Keep the deletion count even if cleanup can't get a turn.
    await inTurn(async () => {
      await removeUnusableEntries(fs, trashFolder).catch(() => undefined);
      await sweepTrashLeftovers(fs, trashFolder, now(), 0).catch(() => undefined);
    }).catch(() => undefined);
  }
  return { deleted, stopped: null };
}

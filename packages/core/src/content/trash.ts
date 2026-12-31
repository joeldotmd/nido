import { type ChangeSender } from "./change-sender.js";
import { dirname, join, posix, resolve } from "node:path";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { tallyFolder } from "../filesystem/folder-tally.js";
import {
  inspectPathChain,
  resolvePathWithinRoot,
  type PathChainIssue,
} from "../filesystem/path-safety.js";
import { createId } from "../utils/id.js";
import { readNestCatalog, summarizeCatalogEntries } from "./catalog-items.js";
import { refreshNestCatalog } from "./catalog.js";
import type { TrashRetention } from "../settings/setting-choices.js";
import { claimChange } from "./change-runner.js";
import type { TrashListItem, TrashRefusal } from "./content-contract.js";
import { findItemByPath } from "./item-lookup.js";
import { ProtectedContentPathError, resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { listTransferTransactionIds, peekTransferTransaction } from "./transfer-state.js";
import { isPathInside } from "./transfer-path.js";
import type { TransferAuthority } from "./transfer-types.js";
import {
  createEntry,
  ensureTrashFolder,
  entryPaths,
  readTrashRows,
  removeEmptyEntry,
  sweepTrashLeftovers,
  trashFolderState,
  TRASH_RELATIVE_DIR,
  writeTrashAudit,
  type TrashFileSystem,
} from "./trash-state.js";
import { isShownInTrash, type TrashShow } from "./trash-shows.js";
import { trashExpiresAt } from "./trash-text.js";
import { TrashError, type TrashEntry, type TrashErrorCode } from "./trash-types.js";
import { ContentInspectError } from "./types.js";
import { uploadPlacesInUse } from "./upload-journal.js";
import { listedPath } from "../filesystem/listed-name.js";

export type MoveToTrashOptions = {
  /** Use `local-api` for API requests and `local-cli` for the CLI command. */
  authority: TransferAuthority;
  sender?: ChangeSender;
  fs?: TrashFileSystem;
  now?: () => Date;
  idFactory?: () => string;
  /**
   * Preserve the original spelling in refusal messages when callers resolve paths before passing
   * them here.
   */
  typedPath?: string;
  /**
   * Pass the upload's absolute journal path so its Replace or Merge isn't stopped by that upload's
   * own places.
   */
  uploadJournal?: string | null;
  /** Defaults to true. Batch callers can disable this and refresh once after all moves. */
  refreshCatalog?: boolean;
  /**
   * Defaults to true. Cleanup reads every trash entry, so enable it only for the last move in a
   * batch.
   */
  sweepLeftovers?: boolean;
  /**
   * Set for a trash operation within Replace. Call `releaseTrashAudit` when the whole change
   * finishes or fails.
   */
  partOfChange?: boolean;
};

/** How many times a new entry ID is taken when its folder is already there. */
const ENTRY_ID_ATTEMPTS = 5;

const cannot = (path: string, reason: string) => `Unable to move \`${path}\` to trash: ${reason}.`;

/**
 * Keep Core’s message and include the path and failure details for clients reporting a move to
 * trash.
 */
const refused = (
  code: TrashErrorCode,
  path: string,
  reason: string,
  details: Pick<TrashRefusal, "reason" | "systemCode"> = {},
) => new TrashError(code, cannot(path, reason), null, { action: "trash", path, ...details });

/** What follows every "this Nest's trash folder is damaged." */
export const TRASH_DAMAGED_FIX =
  " To fix it, remove the file or link at `.nido/trash` in this Nest.";

/** The error for a file system error while the item moves. */
function moveFailure(path: string, error: unknown): TrashError {
  const code = fileErrorCode(error);
  const details = { systemCode: code };
  if (code === "ENOENT") return refused("not-found", path, "it was moved or deleted", details);
  if (code === "EXDEV") return refused("other-drive", path, "it's on another drive", details);
  // Something holds the item open, such as another app on Windows: not a permission the user lacks.
  if (code === "EBUSY") {
    return refused("not-permitted", path, "it is being used by another app", details);
  }
  if (code === "EACCES" || code === "EPERM") {
    return refused("not-permitted", path, "you don't have the necessary permissions", details);
  }
  return refused("failed", path, failureReason(error, "Nido couldn't move it to trash"), details);
}

/**
 * The plain reason for a file system error. Falls back to the error's code when there's no plain
 * reason for it, and to the step that failed when the error has no code.
 */
export function failureReason(error: unknown, step: string): string {
  const code = fileErrorCode(error);
  if (code === undefined) return step;
  const reason = plainFileErrorReason(error);
  return reason.startsWith("an unexpected error") ? `the file system returned \`${code}\`` : reason;
}

/** The error for a file system error while the trash is made ready, where ENOENT isn't the item's. */
function trashFailure(path: string, error: unknown): TrashError {
  return fileErrorCode(error) === "ENOENT" || fileErrorCode(error) === undefined
    ? refused("failed", path, failureReason(error, "Nido couldn't prepare the trash folder"), {
        reason: "trash-folder",
        systemCode: fileErrorCode(error),
      })
    : moveFailure(path, error);
}

/** Map the path check to the reason code that corresponds to `pathChainReason`. */
export function pathChainRefusal(issue: PathChainIssue): TrashRefusal["reason"] {
  if (issue.kind === "root-ancestor-symlink" || issue.kind === "root-symlink") {
    return "nest-symlink";
  }
  if (issue.kind === "root-ancestor-not-directory" || issue.kind === "root-not-directory") {
    return "nest-not-a-folder";
  }
  return issue.kind === "symlink" ? "symlink" : "not-a-folder";
}

/** Why a path chain issue stops a move to trash. */
export function pathChainReason(issue: PathChainIssue): string {
  if (issue.kind === "root-ancestor-symlink" || issue.kind === "root-symlink") {
    return "the path to this Nest goes through a symbolic link";
  }
  if (issue.kind === "root-ancestor-not-directory" || issue.kind === "root-not-directory") {
    return "the path to this Nest isn't a folder";
  }
  if (issue.kind === "symlink") return "a folder in the path is a symbolic link";
  return "part of the path isn't a folder";
}

/**
 * A path outside the Nest, or reached through a symlink or a file, is refused as `outside-root`.
 * The sentence says which part of the path stopped it.
 */
async function unsafePathError(
  fs: TrashFileSystem,
  nestRoot: string,
  inputPath: string,
  typedPath: string = inputPath,
): Promise<ContentInspectError> {
  let relativePath: string;
  try {
    relativePath = resolvePathWithinRoot(nestRoot, inputPath).relativePath;
  } catch {
    return new ContentInspectError("outside-root", cannot(typedPath, "it's outside this Nest"), {
      action: "trash",
      path: typedPath,
      reason: "outside-nest",
    });
  }
  const parent = relativePath === "." ? "." : posix.dirname(relativePath);
  const issue = await inspectPathChain(fs, resolve(nestRoot), parent);
  const reason = issue ? pathChainReason(issue) : "part of the path isn't a folder";
  return new ContentInspectError("outside-root", cannot(relativePath, reason), {
    action: "trash",
    path: relativePath,
    reason: issue ? pathChainRefusal(issue) : "not-a-folder",
  });
}

/** Whether one of the two paths is the other or inside it. */
const overlaps = (a: string, b: string) => isPathInside(a, b) || isPathInside(b, a);

/**
 * True when an unfinished move or copy, or an upload that may still be running, has a path at the
 * item, inside it or above it. Pass the asking upload's absolute journal path so its own places
 * don't count.
 */
export async function isInUse(
  nestRoot: string,
  absolutePath: string,
  now: Date,
  uploadJournal: string | null = null,
): Promise<boolean> {
  for (const id of await listTransferTransactionIds(nodeFileSystem, nestRoot)) {
    const tx = await peekTransferTransaction(nodeFileSystem, nestRoot, id);
    if (!tx) continue;
    const source = resolve(tx.sourceRootPath, tx.sourcePath);
    const target = resolve(tx.targetRootPath, tx.targetPath);
    if (overlaps(source, absolutePath) || overlaps(target, absolutePath)) return true;
  }
  const places = await uploadPlacesInUse(nestRoot, now, uploadJournal);
  return places.some((place) => overlaps(resolve(nestRoot, place), absolutePath));
}

type ItemDescription = Pick<
  TrashEntry,
  "kind" | "role" | "ids" | "size" | "items" | "pages" | "projects"
>;

/** What the entry records about the item: its kind, IDs, size, and what a folder holds. */
async function describeItem(
  fs: TrashFileSystem,
  nestRoot: string,
  path: string,
  absolutePath: string,
  isFolder: boolean,
): Promise<ItemDescription> {
  const { kind, role, id } = await findItemByPath(nestRoot, path, { fs });
  const catalog = await readNestCatalog(nestRoot, fs);
  const under = catalog.entries.filter(
    (entry) => entry.path === path || entry.path.startsWith(`${path}/`),
  );
  const ids = under.flatMap((entry) =>
    entry.id ? [{ id: entry.id, kind: entry.kind, path: entry.path }] : [],
  );
  // Include newly assigned IDs even before the next catalog refresh.
  if (
    id !== null &&
    kind !== "invalid-reference" &&
    kind !== "unsupported" &&
    !ids.some((held) => held.id === id)
  ) {
    ids.unshift({ id, kind, path });
  }
  if (!isFolder) {
    const size = Number((await fs.describe(absolutePath))?.size ?? 0);
    return { kind, role, ids, size, items: null, pages: 0, projects: 0 };
  }
  const { items, size } = await tallyFolder(absolutePath);
  const pages = under.filter((entry) => entry.path !== path && entry.kind === "page");
  const summaries = await summarizeCatalogEntries(
    nestRoot,
    pages.map((entry) => ({
      entry,
      hidden: { gitIgnored: false, revealedBy: null },
      show: true,
    })),
    { fs },
  );
  const projects = summaries.filter((summary) => summary.role === "project").length;
  return { kind, role, ids, size, items, pages: pages.length, projects };
}

/**
 * Asks nothing, because a move to trash can be undone. Refuses the Nest's top, anything in `.nido`
 * or a `.git`, a path through a symlink, and an item a move or upload is using. A failed rename
 * leaves the item where it was and no entry behind. The audit record and the catalog refresh follow
 * the move.
 */
export async function moveToTrash(
  nestRoot: string,
  inputPath: string,
  options: MoveToTrashOptions,
): Promise<TrashEntry> {
  const fs = options.fs ?? nodeFileSystem;
  const now = options.now ?? (() => new Date());
  const idFactory = options.idFactory ?? createId;

  const { absolutePath, relativePath: typedPath } = await resolveSafeContentMutationTarget(
    fs,
    nestRoot,
    inputPath,
  ).catch(async (error: unknown) => {
    if (error instanceof ProtectedContentPathError) throw error;
    // The check resolved the path inside the Nest before it read anything, so this can't throw.
    if (fileErrorCode(error) !== undefined) {
      throw moveFailure(resolvePathWithinRoot(nestRoot, inputPath).relativePath, error);
    }
    throw await unsafePathError(fs, nestRoot, inputPath, options.typedPath);
  });
  let path = typedPath;
  if (path === ".") {
    throw new TrashError(
      "nest-top",
      "Unable to move a Nest to trash. Delete the Nest instead.",
      null,
      { action: "trash", path },
    );
  }
  // A file where a folder above the item should be makes the item look missing; the folder above
  // tells the two apart.
  const underFile = () =>
    new ContentInspectError("outside-root", cannot(path, "part of the path isn't a folder"), {
      action: "trash",
      path,
      reason: "not-a-folder",
    });
  const found = await fs.stat(absolutePath).catch((error: unknown) => {
    throw moveFailure(path, error);
  });
  if (!found) {
    const folder = await fs.stat(dirname(absolutePath)).catch(() => null);
    if (folder && folder.kind !== "directory") throw underFile();
    throw refused("not-found", path, "it was moved or deleted");
  }
  // Record the full path as listed so Replace can invalidate the old row even if a parent folder’s
  // name differs in case.
  path = await listedPath(fs, nestRoot, path);
  if (await isInUse(nestRoot, absolutePath, now(), options.uploadJournal)) {
    throw refused("busy", path, "it is being used by another move or upload");
  }

  if ((await fs.stat(join(nestRoot, ".nido")))?.kind !== "directory") {
    throw refused("no-nido-folder", path, "the Nest has no `.nido` folder");
  }
  if ((await trashFolderState(fs, nestRoot)) === "damaged") {
    throw new TrashError(
      "trash-damaged",
      `${cannot(path, "this Nest's trash folder is damaged")}${TRASH_DAMAGED_FIX}`,
      null,
      { action: "trash", path },
    );
  }
  const trashFolder = await ensureTrashFolder(fs, nestRoot).catch((error: unknown) => {
    throw trashFailure(path, error);
  });

  const description = await describeItem(
    fs,
    nestRoot,
    path,
    absolutePath,
    found.kind === "directory",
  );
  if (options.sweepLeftovers !== false) await sweepTrashLeftovers(fs, trashFolder, now());

  const name = posix.basename(path);
  let entry: TrashEntry | null = null;
  let taken: unknown;
  for (let attempt = 0; attempt < ENTRY_ID_ATTEMPTS && !entry; attempt += 1) {
    const candidate: TrashEntry = {
      schema: "nido.trash-entry.v1",
      id: idFactory(),
      path,
      name,
      kind: description.kind,
      role: description.role,
      chat: null,
      trashedAt: now().toISOString(),
      authority: options.authority,
      ids: description.ids,
      size: description.size,
      items: description.items,
      pages: description.pages,
      projects: description.projects,
    };
    try {
      await createEntry(fs, trashFolder, candidate);
      entry = candidate;
    } catch (error) {
      if (fileErrorCode(error) !== "EEXIST") throw trashFailure(path, error);
      taken = error;
    }
  }
  if (!entry) throw trashFailure(path, taken);

  const paths = entryPaths(trashFolder, entry.id);
  try {
    await fs.rename(absolutePath, join(paths.item, name));
  } catch (error) {
    await removeEmptyEntry(fs, paths.folder);
    throw moveFailure(path, error);
  }

  // The move stands even if bookkeeping fails. Closing the entry can rebuild its audit from
  // `entry.json`, and the next refresh catches up.
  await writeTrashAudit(fs, nestRoot, {
    schema: "nido.trash-audit.v1",
    id: entry.id,
    principal: "local-owner",
    authority: entry.authority,
    sender: options.sender ?? null,
    path: entry.path,
    kind: entry.kind,
    size: entry.size,
    items: entry.items,
    trashedAt: entry.trashedAt,
    outcome: "in-trash",
    endedAt: null,
    restoredTo: null,
    endedAuthority: null,
    endedSender: null,
    runner: options.partOfChange ? await claimChange(entry.id) : null,
  }).catch(() => undefined);
  if (options.refreshCatalog !== false) {
    await refreshNestCatalog(nestRoot, { fs, source: "nido-operation", now }).catch(
      () => undefined,
    );
  }
  return entry;
}

export type ListTrashOptions = {
  fs?: TrashFileSystem;
  /** The time in trash in force. Without it every row's `expiresAt` is null. */
  retention?: TrashRetention;
  /** Only what that list's Trash shows (`isShownInTrash`); every row without it. */
  show?: TrashShow;
};

/**
 * What's in the Nest's trash, newest first. With `retention`, each row says when it's deleted
 * permanently; with `show`, only what that list's Trash shows. Its only write is putting back a
 * stopped delete's item (`readTrashEntry`).
 */
export async function listTrash(
  nestRoot: string,
  options: ListTrashOptions = {},
): Promise<TrashListItem[]> {
  const fs = options.fs ?? nodeFileSystem;
  const state = await trashFolderState(fs, nestRoot);
  if (state === "missing") return [];
  if (state === "damaged") {
    throw new TrashError(
      "trash-damaged",
      `Unable to list trash: this Nest's trash folder is damaged.${TRASH_DAMAGED_FIX}`,
      null,
      { action: "list", path: null },
    );
  }
  const rows = await readTrashRows(fs, join(nestRoot, TRASH_RELATIVE_DIR));
  const { retention, show = "all" } = options;
  const shown = show === "all" ? rows : rows.filter((row) => isShownInTrash(row, show));
  if (retention === undefined) return shown;
  return shown.map((row) => ({ ...row, expiresAt: trashExpiresAt(row.trashedAt, retention) }));
}

/**
 * Match newest first by Nest-relative path. Damaged entries use their item name at the Nest root,
 * just as restore does.
 */
export async function listTrashAt(
  nestRoot: string,
  path: string,
  options: ListTrashOptions = {},
): Promise<TrashListItem[]> {
  const rows = await listTrash(nestRoot, options);
  return rows.filter((row) => (row.path ?? row.name) === path);
}

import { type ChangeSender } from "./change-sender.js";
import { mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { snapshotDigestAt } from "./transfer-snapshot.js";
import { nidoTempName } from "../filesystem/nest-exclusions.js";
import type { ResolvedPathWithinRoot } from "../filesystem/path-safety.js";
import { createId } from "../utils/id.js";
import { ifNameTaken, type DuplicateNames } from "./duplicate-names.js";
import type {
  UploadChoice,
  UploadedItem,
  UploadFailedItem,
  UploadResult,
} from "./content-contract.js";
import {
  checkUploadPath,
  clashesIn,
  nestPath,
  resolveUploadFolder,
  takenBy,
} from "./upload-clashes.js";
import {
  freeCopyName,
  uploadFailure,
  UploadError,
  UploadIncompleteError,
  UploadTrashError,
} from "./upload-names.js";
import { UploadJournal } from "./upload-journal.js";
import {
  assertCanRecord,
  describeReplaced,
  writeUploadRecord,
  type AddedItem,
  type ReplacedItem,
} from "./upload-record.js";
import type { TransferAuthority } from "./transfer-types.js";
import { refreshNestCatalog } from "./catalog.js";
import { moveToTrash } from "./trash.js";
import { putBackFromTrash } from "./trash-restore.js";
import { listedName, listedPath } from "../filesystem/listed-name.js";

const UPLOAD_CHOICES = [
  "merge",
  "replace",
  "keep-both",
  "cancel",
] as const satisfies UploadChoice[];

export const uploadPlanSchema = z
  .object({
    /** The folder the upload goes into, Nest-relative; `.` for the Nest's top level. */
    folder: z.string().min(1),
    /** The choice for each uploaded item, by its own name, when that name is taken. */
    choices: z.record(z.string(), z.enum(UPLOAD_CHOICES)).default({}),
    /** Folders to make, relative to `folder`, so an uploaded folder keeps its empty folders. */
    folders: z.array(z.string()).default([]),
  })
  .strict();

export type UploadPlan = z.infer<typeof uploadPlanSchema>;

/** Reads an upload's plan, refusing anything else. */
export function parseUploadPlan(value: unknown): UploadPlan {
  const parsed = uploadPlanSchema.safeParse(value);
  if (!parsed.success) throw new UploadError("invalid-upload", "Unable to read the upload's plan.");
  return parsed.data;
}

/** One uploaded file: its path relative to the upload's folder, and its bytes. */
export type UploadFile = { path: string; content: AsyncIterable<Uint8Array> };

/** An uploaded item while its files arrive: written beside its place under a temp name. */
type Staged = {
  name: string;
  kind: "file" | "folder";
  temp: string;
  /** Number of files staged for this item, including nested files. */
  files: number;
};

/**
 * Writes `content` to a new file at `path`, refusing one already there. The file is made before
 * any bytes are read: made while they fail, it could turn up after the upload cleared its temp
 * files, and stay.
 */
async function writeNewFile(path: string, content: AsyncIterable<Uint8Array>): Promise<void> {
  const file = await open(path, "wx");
  await pipeline(content, file.createWriteStream());
}

/** A name the file system finds too long is the upload's fault; anything else isn't. */
function stagingError(error: unknown, path: string): unknown {
  if (fileErrorCode(error) === "ENAMETOOLONG") {
    return new UploadError("invalid-upload", `Unable to upload \`${path}\`: a name is too long`);
  }
  return error;
}

function duplicatePath(path: string): UploadError {
  return new UploadError(
    "invalid-upload",
    `Unable to upload \`${path}\`: it's in the upload twice`,
  );
}

/**
 * Receives an upload's files into temp names beside their places, so nothing shows in the folder
 * until every file has arrived. Files of cancelled items are read and dropped.
 */
async function stageUpload(
  folder: ResolvedPathWithinRoot,
  plan: UploadPlan,
  files: AsyncIterable<UploadFile>,
  staged: Map<string, Staged>,
  cancelled: Set<string>,
  journal: UploadJournal,
): Promise<void> {
  const stage = async (
    names: string[],
    path: string,
    kind: "file" | "folder",
  ): Promise<Staged | null> => {
    const name = names[0]!;
    if (plan.choices[name] === "cancel") {
      cancelled.add(name);
      return null;
    }
    const existing = staged.get(name);
    if (existing) {
      if (existing.kind !== kind || kind === "file") throw duplicatePath(path);
      return existing;
    }
    const entry: Staged = {
      name,
      kind,
      temp: join(folder.absolutePath, nidoTempName(name, createId())),
      files: 0,
    };
    staged.set(name, entry);
    await journal.note("staged", entry.temp, join(folder.absolutePath, name));
    if (kind === "folder") await mkdir(entry.temp);
    return entry;
  };

  for (const path of plan.folders) {
    const names = checkUploadPath(folder, path);
    try {
      const entry = await stage(names, path, "folder");
      if (entry) await mkdir(join(entry.temp, ...names.slice(1)), { recursive: true });
    } catch (error) {
      throw stagingError(error, path);
    }
  }

  for await (const file of files) {
    const names = checkUploadPath(folder, file.path);
    const entry = await stage(names, file.path, names.length > 1 ? "folder" : "file").catch(
      (error: unknown) => {
        throw stagingError(error, file.path);
      },
    );
    if (!entry) {
      for await (const _chunk of file.content);
      continue;
    }
    const target = entry.kind === "file" ? entry.temp : join(entry.temp, ...names.slice(1));
    try {
      if (entry.kind === "folder") await mkdir(dirname(target), { recursive: true });
      await writeNewFile(target, file.content);
      entry.files += 1;
    } catch (error) {
      const code = fileErrorCode(error);
      if (code === "EEXIST" || code === "ENOTDIR" || code === "EISDIR")
        throw duplicatePath(file.path);
      throw stagingError(error, file.path);
    }
  }
}

/** Counts a single file or all files under a directory. A missing path counts as zero. */
async function countFiles(path: string): Promise<number> {
  const found = await nodeFileSystem.stat(path);
  if (found?.kind !== "directory") return found ? 1 : 0;
  let files = 0;
  for (const name of await readdir(path)) files += await countFiles(join(path, name));
  return files;
}

/** What an upload's Replace and Merge need to move what they replace to trash. */
type TrashContext = {
  nestRoot: string;
  authority: TransferAuthority;
  sender?: ChangeSender;
  journal: UploadJournal;
  now: () => Date;
  /**
   * Report the Nest-relative path of each displaced item that stays in the trash, including one we
   * couldn’t put back.
   */
  replaced: (path: string) => void;
};

/**
 * Replaces what has the name at `place` (Nest-relative `path`) with the staged item: the old item
 * moves to the Nest's trash first, where it can be restored, then the new one takes its place.
 * When the new one can't, the old one comes back from the trash; if that fails too, it stays
 * there. Returns what was replaced, for the record.
 */
async function replaceWith(
  temp: string,
  place: string,
  path: string,
  by: ReplacedItem["by"],
  context: TrashContext,
): Promise<ReplacedItem> {
  // Capture the full path before replacing the item. On a case-insensitive disk, the upload can use
  // different capitalization for the item or any parent folder.
  const listed = await listedPath(nodeFileSystem, context.nestRoot, path);
  // Described before it's gone, recorded once the new item has taken its place.
  const old = await describeReplaced(place, listed, by);
  const trashOptions = {
    authority: context.authority,
    sender: context.sender,
    now: context.now,
    uploadJournal: context.journal.file,
  };
  // One refresh at the end of the upload, not one per replaced item.
  const entry = await moveToTrash(context.nestRoot, place, {
    ...trashOptions,
    refreshCatalog: false,
  }).catch((error: unknown) => {
    throw new UploadTrashError(error);
  });
  try {
    await rename(temp, place);
  } catch (error) {
    await putBackFromTrash(context.nestRoot, entry.id, trashOptions).catch((putBack: unknown) => {
      context.replaced(listed);
      throw putBack;
    });
    throw error;
  }
  context.replaced(listed);
  return { ...old, trashEntryId: entry.id, digest: await snapshotDigestAt(nodeFileSystem, place) };
}

/**
 * Track additions and replacements for undo, along with the total file count.
 * Count Merge additions separately because a merge can add files without replacing any.
 */
type UploadChanges = {
  replaced: ReplacedItem[];
  added: AddedItem[];
  mergeAdded: number;
  files: number;
};

/** An item the upload put where nothing had its name, as it left it. */
const addedItem = async (absolutePath: string, path: string): Promise<AddedItem> => ({
  path,
  digest: await snapshotDigestAt(nodeFileSystem, absolutePath),
});

/** What a Merge has done so far: how much landed, what it added, and the files it left out. */
type MergeProgress = { landed: number; added: AddedItem[]; leftOut: string[] };

/**
 * Puts a staged folder's contents into the folder at `place`, as Merge does. A folder that meets
 * a folder (neither a symlink) merges into it. A file that meets a folder is left out, in
 * `progress.leftOut`: Merge never replaces a folder. Anything else takes its place, replacing a
 * file or a symlink with the name, which goes in `replaced`. Everything else in the folder stays.
 */
async function mergeInto(
  staged: string,
  place: string,
  path: string,
  replaced: ReplacedItem[],
  context: TrashContext,
  progress: MergeProgress,
): Promise<void> {
  // By name, so Merge and its record run in the same order on every system.
  const children = await readdir(staged, { withFileTypes: true });
  children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const child of children) {
    const from = join(staged, child.name);
    const to = join(place, child.name);
    const childPath = posix.join(path, child.name);
    const existing = await nodeFileSystem.stat(to);
    if (!existing) {
      await rename(from, to);
      progress.landed += 1;
      progress.added.push(await addedItem(to, childPath));
      continue;
    }
    if (existing.kind === "directory") {
      // Use the existing subfolder’s spelling for all replacements inside it.
      const listedChild = posix.join(path, await listedName(nodeFileSystem, place, child.name));
      if (child.isDirectory()) await mergeInto(from, to, listedChild, replaced, context, progress);
      else progress.leftOut.push(childPath);
      continue;
    }
    replaced.push(await replaceWith(from, to, childPath, "merge", context));
    progress.landed += 1;
  }
}

/**
 * Merges a staged folder into the one with its name. When it leaves a file out, or stops partway,
 * the folder goes in `failed`, marked `partial` when some of it landed; otherwise it's `merged`.
 */
async function mergeItem(
  item: Staged,
  place: string,
  path: string,
  changes: UploadChanges,
  context: TrashContext,
  failed: UploadFailedItem[],
): Promise<UploadedItem | null> {
  const progress: MergeProgress = { landed: 0, added: [], leftOut: [] };
  const partial = () => (progress.landed > 0 ? { partial: true as const } : {});
  try {
    await mergeInto(item.temp, place, path, changes.replaced, context, progress);
  } catch (error) {
    failed.push({ ...uploadFailure(item.name, error), ...partial() });
    return null;
  } finally {
    // Stopped partway or not, what it added is in the record.
    changes.added.push(...progress.added);
    changes.mergeAdded += progress.added.length;
    // Subtract files left in staging so a partial merge counts only files saved.
    changes.files += item.files - (await countFiles(item.temp));
  }
  if (progress.leftOut.length === 0) return { name: item.name, path, outcome: "merged" };
  for (const leftOut of progress.leftOut) {
    failed.push({ name: item.name, reason: "folder-in-place", path: leftOut, ...partial() });
  }
  return null;
}

/**
 * Puts one staged item in its place, following its choice when its name is taken. Returns null
 * for a Merge that went in `failed`.
 */
async function placeItem(
  folder: ResolvedPathWithinRoot,
  item: Staged,
  choice: UploadChoice | undefined,
  stillToPlace: ReadonlySet<string>,
  changes: UploadChanges,
  context: TrashContext,
  failed: UploadFailedItem[],
): Promise<UploadedItem | null> {
  const place = join(folder.absolutePath, item.name);
  const path = nestPath(folder, item.name);
  const existing = await takenBy(folder, item.name);
  if (!existing) {
    await rename(item.temp, place);
    changes.added.push(await addedItem(place, path));
    changes.files += item.files;
    return { name: item.name, path, outcome: "created" };
  }
  if (choice === "merge") {
    // Start the merge with the destination folder’s listed name so replaced paths match earlier
    // listings.
    const listed = await listedPath(nodeFileSystem, folder.rootPath, path);
    return mergeItem(item, place, listed, changes, context, failed);
  }
  if (choice === "replace") {
    changes.replaced.push(await replaceWith(item.temp, place, path, "replace", context));
    changes.files += item.files;
    return { name: item.name, path, outcome: "replaced" };
  }
  const copyName = await freeCopyName(
    item.name,
    item.kind === "folder",
    async (candidate) => stillToPlace.has(candidate) || (await takenBy(folder, candidate)) !== null,
  );
  const copyPlace = join(folder.absolutePath, copyName);
  await rename(item.temp, copyPlace);
  changes.added.push(await addedItem(copyPlace, nestPath(folder, copyName)));
  changes.files += item.files;
  return { name: item.name, path: nestPath(folder, copyName), outcome: "kept-both" };
}

export type ReceiveUploadOptions = {
  authority: TransferAuthority;
  sender?: ChangeSender;
  /**
   * The Duplicate names setting, for a taken name the plan has no choice for: under `keep-both`
   * it's kept beside the other, as Keep both does, and under `replace` the item there goes to the
   * trash, as Replace does. Without it, or under `ask`, it's refused.
   */
  duplicateNames?: DuplicateNames;
  now?: () => Date;
  /**
   * Pass the Nest-relative destinations and the final placement step to the caller for scheduling.
   * Without this callback, place the files immediately.
   */
  place?: <T>(places: string[], step: () => Promise<T>) => Promise<T>;
  /**
   * Report each Nest-relative path where Replace or Merge sent an item to the trash, even if the
   * upload later fails.
   */
  replaced?: (path: string) => void;
  /**
   * Before placing any files, check each Replace or Merge against the item at its Nest-relative
   * path. If the check fails, discard that choice and report `upload-clash` if the name is still
   * taken, regardless of the duplicate name setting.
   */
  stillAsked?: (path: string) => boolean;
};

/**
 * Saves uploaded files, and folders with their structure, into a folder of the Nest or its top
 * level. Nothing shows in the folder until every file has arrived. Then, if a name is taken and
 * the plan has no choice for it (`ifNameTaken`, under the Duplicate names setting), nothing is put
 * in place and the upload fails with `upload-clash`, listing those names. Otherwise each item is put in place by its choice:
 * Merge puts a folder's contents into the folder with its name, never replacing a folder with a
 * file (that file is left out and listed as not landed), Replace swaps it for what has its
 * name, Keep both saves it under a free name such as `report (2).pdf`, and Cancel leaves it out.
 * Replace and Merge move displaced items to the Nest's trash. If that fails, skip the
 * replacement and include the trash error in `failed`. The record in `.nido/audit/uploads/`
 * lists additions and links each replacement to its trash entry. Reject paths inside
 * `.nido` or `.git`. Replacing a folder moves it to the trash with any `.git` inside it.
 */
export async function receiveUpload(
  nestRoot: string,
  plan: UploadPlan,
  files: AsyncIterable<UploadFile>,
  options: ReceiveUploadOptions,
): Promise<UploadResult> {
  const now = options.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const folder = await resolveUploadFolder(nestRoot, plan.folder);
  // The journal and the record go in `.nido`.
  await assertCanRecord(folder.rootPath);
  const journal = new UploadJournal(folder.rootPath);
  const staged = new Map<string, Staged>();
  const cancelled = new Set<string>();
  const removeStaged = () =>
    Promise.all(
      [...staged.values()].map((item) => rm(item.temp, { recursive: true, force: true })),
    );

  try {
    try {
      await stageUpload(folder, plan, files, staged, cancelled, journal);
    } catch (error) {
      // A file system error, such as a full disk, stops the upload before anything lands; an
      // error that isn't one, such as the client going away, stays as it is.
      if (error instanceof UploadError || fileErrorCode(error) === undefined) throw error;
      throw new UploadIncompleteError(
        [...cancelled].map((name) => ({
          name,
          path: nestPath(folder, name),
          outcome: "cancelled",
        })),
        [...staged.keys()].map((name) => uploadFailure(name, error)),
      );
    }
    if (staged.size === 0 && cancelled.size === 0) {
      throw new UploadError("invalid-upload", "Unable to upload: there's nothing in it.");
    }
    const places = [...staged.keys()].map((name) => nestPath(folder, name));
    const place = options.place ?? ((_places, step) => step());
    return await place(places, async () => {
      const isOutdated = (name: string) =>
        (plan.choices[name] === "replace" || plan.choices[name] === "merge") &&
        options.stillAsked?.(nestPath(folder, name)) === false;
      const outdated = new Set([...staged.keys()].filter(isOutdated));
      const choice = (name: string) =>
        outdated.has(name)
          ? undefined
          : ifNameTaken(plan.choices[name], options.duplicateNames ?? "ask");
      const unanswered = await clashesIn(
        folder,
        [...staged.values()].filter((item) => choice(item.name) === undefined),
      );
      if (unanswered.length > 0) {
        const names = unanswered.map((clash) => `“${clash.name}”`).join(", ");
        throw new UploadError(
          "upload-clash",
          `Unable to upload: ${names} ${unanswered.length === 1 ? "is" : "are"} already taken.`,
          unanswered,
        );
      }

      for (const item of staged.values()) {
        const existing = await takenBy(folder, item.name);
        if (plan.choices[item.name] === "merge" && existing !== null) {
          if (item.kind !== "folder" || existing !== "folder") {
            throw new UploadError(
              "invalid-upload",
              `Unable to merge “${item.name}”: only a folder merges into a folder`,
            );
          }
        }
      }

      const items: UploadedItem[] = [];
      const failed: UploadFailedItem[] = [];
      const replaced: ReplacedItem[] = [];
      const changes: UploadChanges = { replaced, added: [], mergeAdded: 0, files: 0 };
      const changedExisting = () => replaced.length > 0 || changes.mergeAdded > 0;
      const stillToPlace = new Set(staged.keys());
      let outcome: "complete" | "failed" = "failed";
      let changeId: string | null = null;
      try {
        // One item that can't land doesn't stop the others.
        for (const item of staged.values()) {
          stillToPlace.delete(item.name);
          try {
            const placed = await placeItem(
              folder,
              item,
              choice(item.name),
              stillToPlace,
              changes,
              {
                nestRoot: folder.rootPath,
                authority: options.authority,
                sender: options.sender,
                journal,
                now,
                replaced: options.replaced ?? (() => {}),
              },
              failed,
            );
            if (placed) items.push(placed);
          } catch (error) {
            failed.push(uploadFailure(item.name, error));
          }
        }
        if (failed.length === 0) outcome = "complete";
      } finally {
        if (changedExisting()) {
          // The catalog catches up once with everything Replace and Merge moved to trash; one that
          // fails doesn't undo the upload, and the next refresh catches up.
          await refreshNestCatalog(folder.rootPath, { source: "nido-operation", now }).catch(
            () => undefined,
          );
        }
        // Skip the record if every item was canceled or failed before placement.
        if (replaced.length > 0 || changes.added.length > 0) {
          const id = createId();
          await writeUploadRecord(folder.rootPath, {
            schema: "nido.upload-audit.v2",
            id,
            principal: "local-owner",
            authority: options.authority,
            sender: options.sender ?? null,
            folder: folder.relativePath,
            startedAt,
            completedAt: now().toISOString(),
            outcome,
            files: changes.files,
            replaced,
            added: changes.added,
          }).then(
            () => (changeId = id),
            (error: unknown) => {
              // A plain upload can succeed without undo. Replace and Merge require a record.
              if (changedExisting()) throw error;
            },
          );
        }
      }
      for (const name of cancelled) {
        items.push({ name, path: nestPath(folder, name), outcome: "cancelled" });
      }
      if (failed.length > 0) throw new UploadIncompleteError(items, failed, changeId);
      return { items, changeId, replaced: replaced.map((item) => item.path) };
    });
  } finally {
    await removeStaged();
    await journal.close();
  }
}

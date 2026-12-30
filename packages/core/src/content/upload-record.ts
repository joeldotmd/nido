import { type ChangeSender } from "./change-sender.js";
import { lstat } from "node:fs/promises";
import { z } from "zod";
import { join, posix } from "node:path";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { tallyFolder } from "../filesystem/folder-tally.js";
import { ensureManagedDirectory } from "./catalog-state.js";
import type { TransferAuthority } from "./transfer-types.js";

export const UPLOAD_RECORDS_RELATIVE_DIR = posix.join(".nido", "audit", "uploads");

/** Something an upload replaced, as it was just before: never its content. */
export type ReplacedItem = {
  /** Nest-relative. */
  path: string;
  /** A symlink counts as a file. */
  kind: "file" | "folder";
  /** A file's size in bytes. */
  size?: number;
  /** How many files and folders a folder held, at any depth. */
  items?: number;
  /** The choice that replaced it: Replace on the item, or Merge on a folder holding it. */
  by: "replace" | "merge";
  /** Its entry in the Nest's trash, where it went, `.nido/trash/<id>/`. */
  trashEntryId?: string;
  /**
   * What took its place, as its snapshot digest (`scanTransferSnapshot`), so the upload's undo can
   * tell whether it changed since. Null when it couldn't be scanned.
   */
  digest?: string | null;
};

/** Something the upload put where nothing had its name, by Merge or not, as it left it. */
export type AddedItem = {
  /** Nest-relative. */
  path: string;
  /** Its snapshot digest, so the upload's undo can tell whether it changed since. */
  digest: string | null;
};

/**
 * Uploads that add or replace items write `.nido/audit/uploads/<id>.json`.
 * Version 2 adds the `added` list and a `digest` for each replacement.
 */
export type UploadRecord = {
  schema: "nido.upload-audit.v2";
  id: string;
  principal: "local-owner";
  /** The upload route records `local-api` for both browsers and programs. */
  authority: TransferAuthority;
  sender: ChangeSender | null;
  /** The folder the upload went into, Nest-relative. */
  folder: string;
  startedAt: string;
  completedAt: string;
  /** `failed` when the upload stopped partway; `replaced` then lists what it had replaced. */
  outcome: "complete" | "failed";
  replaced: ReplacedItem[];
  /** Counts files at every depth, excluding folders and skipped files. */
  files: number;
  /** Everything it added where nothing had the name, Merge's and the rest, in the order it landed. */
  added: AddedItem[];
};

/**
 * Undo needs the additions and the before and after states of each replacement.
 * Version 1 records lack digests and the `added` list.
 */
export const UploadRecordSchema = z.object({
  schema: z.enum(["nido.upload-audit.v1", "nido.upload-audit.v2"]),
  id: z.string(),
  folder: z.string(),
  /** Older records have no file count. */
  files: z.number().int().nonnegative().nullable().default(null),
  replaced: z.array(
    z.object({
      path: z.string(),
      trashEntryId: z.string().optional(),
      digest: z.string().nullable().optional(),
    }),
  ),
  added: z.array(z.object({ path: z.string(), digest: z.string().nullable() })).default([]),
});

/** What has `absolutePath` now, for the record, just before it's replaced. */
export async function describeReplaced(
  absolutePath: string,
  path: string,
  by: ReplacedItem["by"],
): Promise<ReplacedItem> {
  const stats = await lstat(absolutePath);
  return stats.isDirectory()
    ? { path, kind: "folder", items: (await tallyFolder(absolutePath)).items, by }
    : { path, kind: "file", size: stats.size, by };
}

/** Checks that the Nest has its `.nido` folder, where an upload's journal and record go. */
export async function assertCanRecord(nestRoot: string): Promise<void> {
  if ((await nodeFileSystem.stat(join(nestRoot, ".nido")))?.kind !== "directory") {
    throw new Error(`Unable to upload: the Nest has no \`.nido\` folder`);
  }
}

/** Writes the upload's record, creating `.nido/audit/uploads` when needed. */
export async function writeUploadRecord(nestRoot: string, record: UploadRecord): Promise<void> {
  const folder = await ensureManagedDirectory(
    nodeFileSystem,
    nestRoot,
    UPLOAD_RECORDS_RELATIVE_DIR,
  );
  await writeTextAtomic(
    nodeFileSystem,
    join(folder, `${record.id}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
  );
}

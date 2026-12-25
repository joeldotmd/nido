import { join, posix } from "node:path";
import { z } from "zod";
import type { FileSystem } from "../filesystem/filesystem.js";
import { isProcessAlive } from "../filesystem/process-liveness.js";
import { readRecordText, type RecordFileSystem } from "../filesystem/regular-file.js";

/** The Nest's catalog folder: the index of everything in the Nest, its pending state and lock. */
export const CATALOG_RELATIVE_DIR = posix.join(".nido", "catalog");
/** Where older Nido kept the catalog: moved to the new folder, and read only until then. */
export const LEGACY_CATALOG_RELATIVE_DIR = posix.join(".nido", "reconciliation");

export const CatalogLockSchema = z.object({
  token: z.string().min(1),
  pid: z.number().int().positive(),
  startedAt: z.string().datetime({ offset: true }),
});

type CatalogLocationFileSystem = RecordFileSystem & Pick<FileSystem, "rename">;

const LEGACY_FOLDER_WARNING =
  "Old catalog folder .nido/reconciliation/ is no longer used. Remove it once every Nido daemon is updated.";

let warnedAboutLegacyFolder = false;

/** The process holding the catalog lock at `lockPath`, or undefined when there's no readable lock. */
export async function readCatalogLockHolder(
  fs: RecordFileSystem,
  lockPath: string,
): Promise<number | undefined> {
  try {
    const text = await readRecordText(fs, lockPath);
    return text === null ? undefined : CatalogLockSchema.parse(JSON.parse(text)).pid;
  } catch {
    return undefined;
  }
}

async function isDirectory(fs: CatalogLocationFileSystem, path: string): Promise<boolean> {
  return (await fs.stat(path))?.kind === "directory";
}

/**
 * Moves an older Nest's catalog folder into place before the catalog is locked. Returns "busy"
 * without moving while the old lock names a live process, so the caller waits. If both folders
 * exist, the new one is used and a warning is logged once per process.
 */
export async function ensureCatalogLocation(
  nestRoot: string,
  fs: CatalogLocationFileSystem,
  warn: (message: string) => void = console.warn,
): Promise<"ready" | "busy"> {
  const catalogDir = join(nestRoot, CATALOG_RELATIVE_DIR);
  const legacyDir = join(nestRoot, LEGACY_CATALOG_RELATIVE_DIR);
  if (!(await isDirectory(fs, legacyDir))) return "ready";
  if (await isDirectory(fs, catalogDir)) {
    if (!warnedAboutLegacyFolder) {
      warnedAboutLegacyFolder = true;
      warn(LEGACY_FOLDER_WARNING);
    }
    return "ready";
  }
  const holder = await readCatalogLockHolder(fs, join(legacyDir, "lock.json"));
  if (holder !== undefined && isProcessAlive(holder)) return "busy";
  try {
    // Same parent folder, so the move is one atomic rename. A stale lock moves with it.
    await fs.rename(legacyDir, catalogDir);
  } catch (error) {
    // Another process may have moved it first.
    if (!(await isDirectory(fs, catalogDir))) throw error;
  }
  return "ready";
}

/**
 * Falls back to the old index until the new folder exists, so reads work before the daemon is
 * updated. A read never moves anything.
 */
export async function catalogIndexReadPath(
  nestRoot: string,
  fs: Pick<FileSystem, "stat">,
): Promise<string> {
  const useLegacy =
    (await fs.stat(join(nestRoot, CATALOG_RELATIVE_DIR))) === null &&
    (await fs.stat(join(nestRoot, LEGACY_CATALOG_RELATIVE_DIR)))?.kind === "directory";
  return join(
    nestRoot,
    useLegacy ? LEGACY_CATALOG_RELATIVE_DIR : CATALOG_RELATIVE_DIR,
    "index.json",
  );
}

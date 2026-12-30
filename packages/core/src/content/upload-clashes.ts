import { join, posix } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  isGitName,
  isNidoName,
  isNidoTempName,
  MAX_NAME_BYTES,
} from "../filesystem/nest-exclusions.js";
import type { ResolvedPathWithinRoot } from "../filesystem/path-safety.js";
import type { UploadClash, UploadItem } from "./content-contract.js";
import { ProtectedContentPathError, resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { freeCopyName, UploadError, uploadPathNames } from "./upload-names.js";

/** A Nest-relative path, with `.` for the Nest's top level. */
export function nestPath(folder: ResolvedPathWithinRoot, path: string): string {
  return folder.relativePath === "." ? path : posix.join(folder.relativePath, path);
}

/**
 * The folder must be inside the Nest, outside `.nido` and `.git`, reached through no symlink, and
 * a folder now. `.` is the Nest's top level.
 */
export async function resolveUploadFolder(
  nestRoot: string,
  folder: string,
): Promise<ResolvedPathWithinRoot> {
  let resolved;
  try {
    resolved = await resolveSafeContentMutationTarget(nodeFileSystem, nestRoot, folder);
  } catch (error) {
    if (error instanceof ProtectedContentPathError) {
      throw new UploadError("protected", error.message, [], {
        reason: "protected",
        path: error.folder,
      });
    }
    throw new UploadError(
      "invalid-upload",
      `Unable to upload into \`${folder}\`: ${reasonOf(error)}`,
    );
  }
  const entry = await nodeFileSystem.stat(resolved.absolutePath);
  if (entry?.kind !== "directory") {
    throw new UploadError("invalid-upload", `Unable to upload into \`${folder}\`: not a folder`);
  }
  return resolved;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Check each name in an upload's relative path. Refuse `.nido` and `.git`, names too long to save,
 * and Nido's own temp names, which listings hide.
 */
export function checkUploadPath(folder: ResolvedPathWithinRoot, path: string): string[] {
  const names = uploadPathNames(path);
  for (const name of names) {
    const protectedFolder = isNidoName(name) ? ".nido" : isGitName(name) ? ".git" : null;
    if (protectedFolder) {
      throw new UploadError(
        "protected",
        `Unable to write in “${protectedFolder}”: \`${nestPath(folder, path)}\``,
        [],
        { reason: "protected", path: protectedFolder },
      );
    }
    if (Buffer.byteLength(name) > MAX_NAME_BYTES) {
      throw new UploadError("invalid-upload", `Unable to upload \`${path}\`: a name is too long`);
    }
    if (isNidoTempName(name)) {
      throw new UploadError("invalid-upload", `Unable to upload \`${path}\`: Nido uses that name`);
    }
  }
  return names;
}

/** What has `name` in the folder now, if anything. A symlink counts as a file. */
export async function takenBy(
  folder: ResolvedPathWithinRoot,
  name: string,
): Promise<"file" | "folder" | null> {
  const entry = await nodeFileSystem.stat(join(folder.absolutePath, name));
  if (!entry) return null;
  return entry.kind === "directory" ? "folder" : "file";
}

/**
 * Each clash comes with its Keep both name. That name is free in the folder, isn't one of the
 * upload's own, and isn't offered to another clash.
 */
export async function clashesIn(
  folder: ResolvedPathWithinRoot,
  items: readonly UploadItem[],
): Promise<UploadClash[]> {
  const unavailable = new Set(items.map((item) => item.name));
  const clashes: UploadClash[] = [];
  for (const item of items) {
    const existing = await takenBy(folder, item.name);
    if (!existing) continue;
    const keepBothName = await freeCopyName(
      item.name,
      item.kind === "folder",
      async (candidate) =>
        unavailable.has(candidate) || (await takenBy(folder, candidate)) !== null,
    );
    unavailable.add(keepBothName);
    clashes.push({ name: item.name, existing, keepBothName });
  }
  return clashes;
}

/**
 * Checks for clashes without writing, so a client can ask what to do with each before sending any
 * bytes.
 */
export async function findUploadClashes(
  nestRoot: string,
  folder: string,
  items: readonly UploadItem[],
): Promise<UploadClash[]> {
  const resolved = await resolveUploadFolder(nestRoot, folder);
  const seen = new Set<string>();
  for (const item of items) {
    if (checkUploadPath(resolved, item.name).length !== 1) {
      throw new UploadError(
        "invalid-upload",
        `Unable to upload “${item.name}”. Use a single file or folder name without a path.`,
      );
    }
    if (seen.has(item.name)) {
      throw new UploadError("invalid-upload", `Unable to upload “${item.name}” twice`);
    }
    seen.add(item.name);
  }
  return clashesIn(resolved, items);
}

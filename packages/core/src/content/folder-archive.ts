import { lstat, readdir } from "node:fs/promises";
import { basename, join, posix } from "node:path";
import { Readable } from "node:stream";
import { ZipFile } from "yazl";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isGitName, isNidoName, isNidoTempName } from "../filesystem/nest-exclusions.js";
import { openNestFile } from "./file-bytes.js";
import { assertSafeParentChain, resolveContentPath } from "./inspect.js";
import { mediaInfoFor } from "./media-types.js";
import { ContentReadError } from "./read.js";
import { freeCopyName } from "./upload-names.js";
import { ContentInspectError } from "./types.js";

export type FolderArchive = {
  /** The zip's name, the folder's own name with `.zip`, as a download is saved under. */
  name: string;
  files: number;
  /** The zip's bytes. The caller reads it to the end or destroys it. */
  stream: Readable;
};

/** What goes in the zip, in order: folders (kept even when empty) and regular files. */
type ArchiveEntry =
  { kind: "folder"; path: string } | { kind: "file"; path: string; mtime: Date; mode: number };

/** Names a folder's zip leaves out: Nido's own folder, Git's, and Nido's temp files. */
function leftOut(name: string): boolean {
  return isNidoName(name) || isGitName(name) || isNidoTempName(name);
}

/** Skip symlinks and special files so the archive can't reach outside the Nest. */
async function listArchiveEntries(nestRoot: string, relativePath: string): Promise<ArchiveEntry[]> {
  const entries: ArchiveEntry[] = [];
  const walk = async (folder: string): Promise<void> => {
    const children = await readdir(join(nestRoot, folder), { withFileTypes: true });
    children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const child of children) {
      if (leftOut(child.name)) continue;
      const path = folder === "." ? child.name : posix.join(folder, child.name);
      if (child.isDirectory()) {
        entries.push({ kind: "folder", path });
        await walk(path);
      } else if (child.isFile()) {
        const stats = await lstat(join(nestRoot, path));
        entries.push({ kind: "file", path, mtime: stats.mtime, mode: stats.mode });
      }
    }
  };
  await walk(relativePath);
  return entries;
}

/**
 * Zip readers treat a backslash as a separator, and a drive letter such as `C:` at the start of
 * the top folder's name as an absolute path. The backslash and that colon become `_`, in the
 * zip's names only.
 */
function zipSafeName(name: string, isTop: boolean): string {
  const safe = name.replaceAll("\\", "_");
  return isTop ? safe.replace(/^([a-zA-Z]):/u, "$1_") : safe;
}

/**
 * Names that need no change keep theirs. A changed name that's now taken in its folder gets the
 * Keep both numbering, such as `a_b (2).txt`.
 */
async function zipPaths(
  folderPath: string,
  folderName: string,
  entries: readonly ArchiveEntry[],
): Promise<(entryPath: string) => string> {
  const zipPathOf = new Map<string, string>([[folderPath, folderName]]);
  const parentOf = (entryPath: string) => posix.dirname(entryPath);
  // Names already used in each zip folder, those that keep their names first.
  const used = new Map<string, Set<string>>();
  const usedIn = (parent: string) => used.get(parent) ?? used.set(parent, new Set()).get(parent)!;
  for (const item of entries) {
    const name = posix.basename(item.path);
    if (zipSafeName(name, false) === name) usedIn(parentOf(item.path)).add(name);
  }
  for (const item of entries) {
    const name = posix.basename(item.path);
    const parent = parentOf(item.path);
    let zipName = zipSafeName(name, false);
    if (zipName !== name) {
      const names = usedIn(parent);
      if (names.has(zipName)) {
        zipName = await freeCopyName(zipName, item.kind === "folder", async (candidate) =>
          names.has(candidate),
        );
      }
      names.add(zipName);
    }
    zipPathOf.set(item.path, posix.join(zipPathOf.get(parent)!, zipName));
  }
  return (entryPath) => zipPathOf.get(entryPath)!;
}

/** Text compresses well; media and archives are compressed already, so they're stored as is. */
function compresses(name: string): boolean {
  const { mediaType } = mediaInfoFor(name);
  return (
    mediaType.startsWith("text/") ||
    mediaType === "application/json" ||
    mediaType.endsWith("+xml") ||
    mediaType.endsWith("+json")
  );
}

/**
 * Streams the folder as a zip, under its own name. Each file is checked again when it's opened, so
 * a symlink swapped in after the listing is refused, not followed.
 */
export async function openFolderArchive(nestRoot: string, path: string): Promise<FolderArchive> {
  const resolved = resolveContentPath(nestRoot, path);
  await assertSafeParentChain(nodeFileSystem, resolved.rootPath, resolved.relativePath, path);
  const entry = await nodeFileSystem.stat(resolved.absolutePath);
  if (!entry) throw new ContentInspectError("not-found", `Content path does not exist: "${path}"`);
  if (entry.kind === "symlink") {
    throw new ContentInspectError("outside-root", `Content path is a symlink: "${path}"`);
  }
  if (entry.kind !== "directory") {
    throw new ContentReadError(`Content path is not a folder: "${path}"`, "it isn't a folder");
  }
  if (resolved.relativePath !== "." && resolved.relativePath.split("/").some(leftOut)) {
    throw new ContentReadError(
      `Unable to download a folder in \`.nido\` or \`.git\`: "${path}"`,
      "it's in `.nido` or `.git`",
    );
  }

  const entries = await listArchiveEntries(resolved.rootPath, resolved.relativePath);
  const folderName = zipSafeName(basename(resolved.absolutePath), true);
  const inZip = await zipPaths(resolved.relativePath, folderName, entries);

  const zip = new ZipFile();
  const stream = zip.outputStream;
  if (!(stream instanceof Readable)) throw new Error("The zip's output isn't a Node stream.");
  zip.on("error", (error: Error) => stream.destroy(error));
  // Canceling the archive leaves the current file open unless we close it ourselves.
  const open = new Set<Readable>();
  stream.once("close", () => {
    for (const file of open) file.destroy();
  });
  zip.addEmptyDirectory(folderName);
  let files = 0;
  for (const item of entries) {
    if (item.kind === "folder") {
      zip.addEmptyDirectory(inZip(item.path));
      continue;
    }
    files += 1;
    const options = { compress: compresses(item.path), mtime: item.mtime, mode: item.mode };
    zip.addReadStreamLazy(inZip(item.path), options, (done) => {
      openNestFile(resolved.rootPath, item.path).then(
        (file) => {
          const content = file.handle.createReadStream();
          if (stream.destroyed) content.destroy();
          open.add(content);
          content.once("close", () => open.delete(content));
          done(null, content);
        },
        (error: unknown) => done(error, Readable.from([])),
      );
    });
  }
  zip.end();
  return { name: `${folderName}.zip`, files, stream };
}

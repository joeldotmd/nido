/**
 * Puts back a deleted Page from the text the editor loaded and the edits made since. Nothing is
 * overwritten: if the name is taken, the Page comes back beside it as "<name> (restored)".
 */

import { rmdir } from "node:fs/promises";
import { dirname, extname, join, posix, sep } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../../filesystem/filesystem.js";
import { inspectPathChain, resolvePathWithinRoot } from "../../filesystem/path-safety.js";
import type { PageEdit, RetakeStretch, TextChange } from "../content-contract.js";
import { ProtectedContentPathError, resolveSafeContentMutationTarget } from "../mutation-safety.js";
import type { MergePageEditsOptions } from "../page-merge/merge-page-edits.js";
import { savePageText } from "../page-merge/page-save.js";
import type { EditRefusal } from "./apply-page-edits.js";
import { textRevision } from "./text-revision.js";

export type PageRestoreRequest = {
  /** The file's text as the editor loaded it, without a BOM. */
  startText: string;
  startBom: boolean;
  /** The edits made since, against `startText`. */
  edits: PageEdit[];
};

export type PageFileRestoreOutcome =
  | {
      status: "restored";
      /** Where the Page is now: its old path, or the "(restored)" one beside it. */
      path: string;
      /** Whether something else had the old path, so the Page came back beside it. */
      beside: boolean;
      /** The file's text, without a BOM. */
      text: string;
      revision: string;
      /** `startText` becomes `text` with this. */
      change: TextChange;
      retake: RetakeStretch[];
    }
  /** Nothing is written; each edit that can't be saved is named. */
  | { status: "refused"; refused: EditRefusal[] }
  /**
   * The system refused the write, or a folder above the Page can't be made again: no permission,
   * or a file has its name.
   */
  | { status: "not-permitted" }
  /** Something else has the Page's name and every "(restored)" name tried. Nothing is written. */
  | { status: "names-taken" };

export type PageRestoreFileSystem = Pick<FileSystem, "stat" | "mkdir"> &
  Required<Pick<FileSystem, "writeTextExclusive" | "mkdirExclusive">>;

export type PageFileRestoreOptions = MergePageEditsOptions & { fs?: PageRestoreFileSystem };

/** Names tried beside a taken one, after "(restored)" itself. */
const MAX_RESTORED_NAMES = 100;

const MARKDOWN_EXTENSION = /\.md$/iu;

/**
 * Insert the numbered restore suffix before file extensions or after folder names. By default only
 * `.md` paths count as files.
 */
export function restoredName(
  path: string,
  attempt: number,
  isFolder = !MARKDOWN_EXTENSION.test(path),
): string {
  const extension = isFolder ? "" : extname(path);
  const stem = path.slice(0, path.length - extension.length);
  return `${stem} (restored${attempt === 1 ? "" : ` ${attempt}`})${extension}`;
}

const isTaken = (error: unknown) => fileErrorCode(error) === "EEXIST";

/** Refusals that mean the Page can't be written here: no permission, or a file in the way. */
const REFUSED_CODES = new Set(["EACCES", "EPERM", "ENOTDIR", "EEXIST"]);
const NOT_PERMITTED = { status: "not-permitted" } as const;

/** Makes the folders above the Page again; false when the system refuses. */
async function madeParent(fs: PageRestoreFileSystem, path: string): Promise<boolean> {
  try {
    await fs.mkdir(dirname(path));
    return true;
  } catch (error) {
    // EEXIST here means a file has a folder's name above the Page: no name beside it helps.
    if (REFUSED_CODES.has(fileErrorCode(error) ?? "")) return false;
    throw error;
  }
}

/** Treat a file blocking a parent folder as a normal restore refusal by returning null. */
async function writeTarget(fs: PageRestoreFileSystem, nestRoot: string, itemPath: string) {
  try {
    return await resolveSafeContentMutationTarget(fs, nestRoot, itemPath);
  } catch (error) {
    if (error instanceof ProtectedContentPathError) throw error;
    const { rootPath, relativePath } = resolvePathWithinRoot(nestRoot, itemPath);
    const issue = await inspectPathChain(fs, rootPath, posix.dirname(relativePath));
    if (issue?.kind === "ancestor-not-directory") return null;
    throw error;
  }
}

/**
 * If writing `page.md` fails, remove the folder we just made, but only while it's empty. Left
 * behind, it would send a later restore to another name.
 */
async function writePageFolder(
  fs: PageRestoreFileSystem,
  folder: string,
  content: string,
  ownPlace: boolean,
) {
  // Reuse the original folder to preserve links to surviving attachments. Never overwrite a
  // replacement `page.md`.
  if (ownPlace && (await fs.stat(folder))?.kind === "directory") {
    await fs.writeTextExclusive(join(folder, "page.md"), content);
    return;
  }
  await fs.mkdirExclusive(folder);
  try {
    await fs.writeTextExclusive(join(folder, "page.md"), content);
  } catch (error) {
    await rmdir(folder).catch(() => undefined);
    throw error;
  }
}

/**
 * Puts back a Markdown file when `path` ends in `.md`, else a Page folder, reusing one still there
 * without its `page.md`. Missing folders above it are made again. A path in `.nido` or a `.git`, or
 * through a symlink, throws. The caller checks first that the Page isn't back already, because a
 * restore always makes a new file.
 */
export async function restorePageFile(
  nestRoot: string,
  path: string,
  request: PageRestoreRequest,
  options: PageFileRestoreOptions,
): Promise<PageFileRestoreOutcome> {
  const fs = options.fs ?? nodeFileSystem;
  const { startText, startBom } = request;
  // The edits on the text as it was loaded: a file still at that revision.
  const outcome = savePageText(
    { text: startText, bom: startBom },
    { revision: textRevision(startText, startBom), edits: request.edits },
    options,
  );
  if (outcome.status === "refused") return outcome;
  if (outcome.status !== "saved") throw new Error(`Unexpected restore outcome: ${outcome.status}`);
  const content = (startBom ? "﻿" : "") + outcome.text;
  const folder = !MARKDOWN_EXTENSION.test(path);

  for (let attempt = 0; attempt <= MAX_RESTORED_NAMES; attempt++) {
    const itemPath = attempt === 0 ? path : restoredName(path, attempt);
    const target = await writeTarget(fs, nestRoot, itemPath);
    if (!target) return NOT_PERMITTED;
    // Folders that went with the Page come back; the Page itself never replaces anything.
    if (!(await madeParent(fs, target.absolutePath))) return NOT_PERMITTED;
    try {
      if (folder) await writePageFolder(fs, target.absolutePath, content, attempt === 0);
      else await fs.writeTextExclusive(target.absolutePath, content);
    } catch (error) {
      if (isTaken(error)) continue;
      if (REFUSED_CODES.has(fileErrorCode(error) ?? "")) return NOT_PERMITTED;
      throw error;
    }
    return {
      status: "restored",
      path: target.relativePath.split(sep).join("/"),
      beside: attempt > 0,
      text: outcome.text,
      revision: textRevision(outcome.text, startBom),
      change: outcome.change,
      retake: outcome.retake,
    };
  }
  return { status: "names-taken" };
}

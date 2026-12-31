/** If the file changes just before replacement, reread it and merge again. */

import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../../filesystem/filesystem.js";
import {
  leadingBom,
  replaceFileText,
  ReplaceFileError,
  type ReplaceFileOptions,
  type ReplaceFileSystem,
} from "../../filesystem/replace-file.js";
import { inspectContent } from "../inspect.js";
import { resolveSafeContentMutationTarget } from "../mutation-safety.js";
import { pageFilePath } from "../page-document.js";
import { ContentReadError, decodeText, unreadableEntryReason } from "../read.js";
import type { MergePageEditsOptions } from "../page-merge/merge-page-edits.js";
import {
  savePageText,
  type PageSaveFile,
  type PageSaveRequest,
  type PageTextOutcome,
} from "../page-merge/page-save.js";
import { textRevision } from "./text-revision.js";

export type PageFileSystem = ReplaceFileSystem &
  Pick<FileSystem, "stat"> &
  Required<Pick<FileSystem, "readBytes">>;

export type PageFileSaveRequest = PageSaveRequest & {
  /** Save a read-only file too. It stays read-only. */
  writeAnyway?: boolean;
};

export type PageFileSaveOutcome =
  /** `text` is the file's new text, without a BOM. */
  | (Extract<PageTextOutcome, { status: "saved" }> & { revision: string })
  | Exclude<PageTextOutcome, { status: "saved" }>
  | PageWriteFailure;

export type PageFileSaveOptions = MergePageEditsOptions &
  Pick<ReplaceFileOptions, "platform"> & { fs?: PageFileSystem };

/** Times a save reads the file again when it changed between reading and writing. */
export const SAVE_ATTEMPTS = 3;

/** What a write makes of the file as read: text to write and what to answer once it's written, or
 * an answer without writing. */
export type PageRewrite<Saved, Answer> = { write: string; saved: Saved } | { answer: Answer };

/** Why a write didn't happen, though the text to write was made. */
export type PageWriteFailure =
  /** The file kept changing between reading it and writing it. */
  | { status: "changed-again" }
  /** The file is marked read-only, and the request didn't say to save anyway. */
  | { status: "read-only" }
  /** The system refused the write. */
  | { status: "not-permitted" };

type RewriteOptions = Pick<PageFileSaveOptions, "platform" | "fs">;

type RewriteText<Saved, Answer> = (
  file: PageSaveFile,
  filePath: string,
) => PageRewrite<Saved, Answer> | Promise<PageRewrite<Saved, Answer>>;

type RewriteResult<Saved, Answer> =
  { saved: Saved; revision: string } | { answer: Answer } | PageWriteFailure;

/** The file at `path`, or the Markdown file of the page folder there. */
async function textFilePath(nestRoot: string, path: string): Promise<string> {
  // Skip the Git check because repository folders follow the same rules as other folders.
  const entry = await inspectContent(nestRoot, path, { isRepositoryRoot: async () => false });
  if ("kind" in entry && entry.kind === "page") return entry.pagePath;
  if ("kind" in entry && entry.kind === "file") return entry.path;
  let reason = "it's a reference";
  if ("entryKind" in entry) reason = unreadableEntryReason(entry.entryKind);
  else if (entry.kind === "container") reason = "it's a folder";
  throw new ContentReadError(`Content path is not a text file: "${path}"`, reason);
}

/** Like `rewriteTextFile`, but refuses a path that isn't a page. */
export function rewritePageFile<Saved, Answer>(
  nestRoot: string,
  path: string,
  writeAnyway: boolean,
  options: RewriteOptions,
  rewrite: RewriteText<Saved, Answer>,
): Promise<RewriteResult<Saved, Answer>> {
  return rewriteFile("Page", nestRoot, path, writeAnyway, options, rewrite);
}

/**
 * Use the page save loop for any text file. A page folder refers to its Markdown file.
 */
export function rewriteTextFile<Saved, Answer>(
  nestRoot: string,
  path: string,
  options: RewriteOptions,
  rewrite: RewriteText<Saved, Answer>,
): Promise<RewriteResult<Saved, Answer>> {
  return rewriteFile("File", nestRoot, path, false, options, rewrite);
}

/**
 * Reads the page or file at `path`, makes the text to write with `rewrite`, and writes
 * it unless the file changed in between, then tries again from the new file. A path in `.nido` or a
 * `.git`, or through a symlink, throws as it does for any other write.
 */
async function rewriteFile<Saved, Answer>(
  what: "Page" | "File",
  nestRoot: string,
  path: string,
  writeAnyway: boolean,
  options: RewriteOptions,
  rewrite: RewriteText<Saved, Answer>,
): Promise<RewriteResult<Saved, Answer>> {
  const fs = options.fs ?? nodeFileSystem;
  const replaceOptions: ReplaceFileOptions = { writeAnyway };
  if (options.platform) replaceOptions.platform = options.platform;
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    // Find the file again on each attempt, so one deleted or replaced during the save answers as
    // missing, not as a failed read.
    const filePath = await (what === "Page" ? pageFilePath : textFilePath)(nestRoot, path);
    const { absolutePath } = await resolveSafeContentMutationTarget(fs, nestRoot, filePath);
    const bytes = await fs.readBytes(absolutePath);
    const text = decodeText(bytes);
    if (text === null) {
      throw new ContentReadError(
        `${what} is not UTF-8 text: "${path}"`,
        "it isn't valid UTF-8 text",
      );
    }
    const bom = leadingBom(bytes) !== "";
    const made = await rewrite({ text, bom }, filePath);
    if ("answer" in made) return made;

    try {
      await replaceFileText(fs, absolutePath, made.write, bytes, replaceOptions);
    } catch (error) {
      if (error instanceof ReplaceFileError) {
        if (error.code === "read-only") return { status: "read-only" };
        if (error.code === "changed") continue;
      }
      const code = fileErrorCode(error);
      if (code === "EACCES" || code === "EPERM") return { status: "not-permitted" };
      throw error;
    }
    return { saved: made.saved, revision: textRevision(made.write, bom) };
  }
  return { status: "changed-again" };
}

/**
 * Saves edits to a page, a page folder or a Markdown file. A path in `.nido` or a `.git`, or
 * through a symlink, throws as it does for any other write.
 */
export async function savePageFile(
  nestRoot: string,
  path: string,
  request: PageFileSaveRequest,
  options: PageFileSaveOptions,
): Promise<PageFileSaveOutcome> {
  const result = await rewritePageFile(
    nestRoot,
    path,
    request.writeAnyway ?? false,
    options,
    (file): PageRewrite<Extract<PageTextOutcome, { status: "saved" }>, PageFileSaveOutcome> => {
      const outcome = savePageText(file, request, options);
      return outcome.status === "saved"
        ? { write: outcome.text, saved: outcome }
        : { answer: outcome };
    },
  );
  if ("saved" in result) return { ...result.saved, revision: result.revision };
  if ("answer" in result) return result.answer;
  return result;
}

import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import {
  ContentInspectError,
  ContentReadError,
  fileErrorCode,
  findNidoNestRoot,
  FolderWithoutPageError,
  isPermissionError,
  LinePastEndError,
  PathPatternError,
  plainFileErrorReason,
  TextQueryError,
  textQueryReason,
} from "@nido/core";

/** Core resolves `path` relative to `folder`, the Nest root or the nearest directory. */
export type Place = { folder: string; path: string; inNest: boolean; isFolder: boolean };

/** Give the reason and next step. The caller adds the operation and path. */
export class PlaceError extends Error {}

/** Resolves symlinks before looking for the Nest. */
export async function placeAt(path: string): Promise<Place> {
  if (!isAbsolute(path))
    throw new PlaceError("the path is relative. Use an absolute path from `list_roots`");
  const real = await realpath(path);
  const isFolder = (await stat(real)).isDirectory();
  const parent = isFolder ? real : dirname(real);
  const nestRoot = await findNidoNestRoot(parent);
  const folder = nestRoot ?? parent;
  const inside = relative(folder, real).split(sep).join("/");
  return { folder, path: inside || ".", inNest: nestRoot !== null, isFolder };
}

export function absolutePath({ folder }: Place, path: string): string {
  return join(folder, path);
}

export function toolError(operation: string, error: unknown): Error {
  // Core's pattern errors already include the action and the reason.
  if (error instanceof PathPatternError) return new Error(error.message);
  return new Error(`Unable to ${operation}: ${errorReason(error)}.`);
}

function errorReason(error: unknown): string {
  if (error instanceof PlaceError) return error.message;
  if (error instanceof FolderWithoutPageError)
    return "the folder has no page. Use `list_directory` to see what's inside";
  if (error instanceof LinePastEndError) {
    if (error.totalLines === 0) return "the file is empty. Tell the user it has no lines";
    if (error.totalLines === 1) return "the file has only one line. Set `startLine` to 1";
    return `\`startLine\` is past the end of the file. Choose a line from 1 to ${error.totalLines}`;
  }
  if (error instanceof TextQueryError)
    return textQueryReason(error.problem) ?? "the regular expression isn't valid";
  if (error instanceof ContentInspectError && error.code === "not-traversable")
    return "choose a folder outside `.git` and `.nido`";
  const code = fileErrorCode(error);
  if (
    code === "ENOENT" ||
    code === "ENOTDIR" ||
    (error instanceof ContentInspectError && error.code === "not-found")
  )
    return "the path wasn't found. Use `list_directory` to list the parent folder";
  const reason = error instanceof ContentReadError ? error.reason : plainFileErrorReason(error);
  if (isPermissionError(error)) return `${reason}. Tell the user which path you couldn't read`;
  return `${reason}. Tell the user what failed and why`;
}

import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import {
  ContentInspectError,
  ContentReadError,
  fileErrorCode,
  findNidoNestRoot,
  FolderWithoutPageError,
  HomeLocatorReadError,
  isPermissionError,
  LinePastEndError,
  plainFileErrorReason,
} from "@nido/core";

/** Core resolves `path` relative to `folder`, the Nest root or the nearest directory. */
export type Place = { folder: string; path: string; inNest: boolean; isFolder: boolean };

/** Give the reason and next step. The caller adds the operation and path. */
export class PlaceError extends Error {}

/** Resolves symlinks before looking for the Nest. */
export async function placeAt(path: string): Promise<Place> {
  if (!isAbsolute(path))
    throw new PlaceError(
      "the path is relative. Give an absolute path that starts with a root's path from `list_roots`",
    );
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
  if (error instanceof HomeLocatorReadError) {
    return new Error(
      `Unable to read the saved Home location (\`${error.locatorPath}\`): ${error.reason}. Tell the user which path you couldn't read.`,
    );
  }
  return new Error(`Unable to ${operation}: ${errorReason(error)}.`);
}

function errorReason(error: unknown): string {
  if (error instanceof PlaceError) return error.message;
  if (error instanceof FolderWithoutPageError)
    return "the folder has no page. Use `list_directory` to see what's inside";
  if (error instanceof LinePastEndError) {
    if (error.totalLines === 0) return "the file is empty";
    if (error.totalLines === 1) return "the file has only one line. Set `startLine` to 1";
    return `\`startLine\` is past the end of the file. Choose a line from 1 to ${error.totalLines}`;
  }
  const code = fileErrorCode(error);
  if (
    code === "ENOENT" ||
    code === "ENOTDIR" ||
    (error instanceof ContentInspectError && error.code === "not-found")
  )
    return "the path wasn't found. Use `list_directory` to list the parent folder";
  const reason = error instanceof ContentReadError ? error.reason : plainFileErrorReason(error);
  if (isPermissionError(error)) return `${reason}. Tell the user which path you couldn't read`;
  return `${reason}. Tell the user what failed and show them this error`;
}

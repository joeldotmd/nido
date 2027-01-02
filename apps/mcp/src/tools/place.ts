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

export const missingRoot = "the root's folder wasn't found. Use `list_roots` to check its path";
export const missingResult =
  "no current result matches this ID. Use `search` again to get a current ID";
const missingPath = "the path wasn't found. Use `list_directory` to list the parent folder";

export function toolError(operation: string, error: unknown, missing = missingPath): Error {
  if (error instanceof HomeLocatorReadError) {
    return new Error(
      `Unable to read the saved Home location (\`${error.locatorPath}\`): ${error.reason}. Tell the user which path you couldn't read.`,
    );
  }
  if (error instanceof PathPatternError) {
    switch (error.problem) {
      case "empty":
        return new Error("Unable to use the pattern: it's empty. Give a file name or pattern.");
      case "unclosed-bracket":
        return new Error(error.message + " Add the missing `]`.");
      case "unclosed-brace":
        return new Error(error.message + " Add the missing `}`.");
      default:
        // The other messages already tell the reader how to fix the pattern.
        return new Error(error.message);
    }
  }
  return new Error(`Unable to ${operation}: ${errorReason(error, missing)}.`);
}

function errorReason(error: unknown, missing: string): string {
  if (error instanceof PlaceError) return error.message;
  if (error instanceof FolderWithoutPageError)
    return "the folder has no page. Use `list_directory` to see what's inside";
  if (error instanceof LinePastEndError) {
    if (error.totalLines === 0) return "the file is empty";
    if (error.totalLines === 1) return "the file has only one line. Set `startLine` to 1";
    return `\`startLine\` is past the end of the file. Choose a line from 1 to ${error.totalLines}`;
  }
  if (error instanceof TextQueryError) {
    if (error.problem === "empty") return "`query` is empty. Give some text to search for";
    const reason = (textQueryReason(error.problem) ?? "the regular expression isn't valid").replace(
      /^it /,
      "the regular expression ",
    );
    if (error.problem === "line-break") return `${reason}. Search for one line at a time`;
    return `${reason}. Set \`literal\` to true to search for the exact text`;
  }
  if (error instanceof ContentInspectError && error.code === "not-traversable")
    return "the search can't enter `.git` or `.nido`. Choose a folder outside both";
  const code = fileErrorCode(error);
  if (
    code === "ENOENT" ||
    code === "ENOTDIR" ||
    (error instanceof ContentInspectError && error.code === "not-found")
  )
    return missing;
  const reason = error instanceof ContentReadError ? error.reason : plainFileErrorReason(error);
  if (isPermissionError(error)) return `${reason}. Tell the user which path you couldn't read`;
  return `${reason}. Tell the user what failed and show them this error`;
}

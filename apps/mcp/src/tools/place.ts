import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import {
  ContentInspectError,
  ContentReadError,
  fileErrorCode,
  findNidoNestRoot,
  FolderWithoutPageError,
  LinePastEndError,
  PathPatternError,
  plainFileErrorReason,
  TextQueryError,
  textQueryReason,
} from "@nido/core";

/** Core resolves `path` relative to `folder`, the Nest root or the nearest directory. */
export type Place = { folder: string; path: string; inNest: boolean; isFolder: boolean };

/** Give only the reason. The caller adds the action and path. */
export class PlaceError extends Error {}

/** Resolves symlinks before looking for the Nest. */
export async function placeAt(path: string): Promise<Place> {
  if (!isAbsolute(path)) throw new PlaceError("use an absolute path");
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

export function errorReason(error: unknown): string {
  if (error instanceof PlaceError) return error.message;
  if (error instanceof FolderWithoutPageError) return "it's a folder. Use `list_directory`";
  if (error instanceof ContentReadError) return error.reason;
  if (error instanceof LinePastEndError)
    return `\`startLine\` exceeds the line count (${error.totalLines})`;
  if (error instanceof TextQueryError) {
    return textQueryReason(error.problem) ?? "the regular expression isn't valid";
  }
  if (error instanceof ContentInspectError) {
    if (error.code === "not-found") return "not found";
    if (error.code === "not-traversable") return "choose a folder outside `.git` and `.nido`";
  }
  const code = fileErrorCode(error);
  if (code === "ENOENT" || code === "ENOTDIR") return "not found";
  return plainFileErrorReason(error);
}

/** Core's pattern errors already include the action and the reason. */
export function errorMessage(task: string, error: unknown): string {
  if (error instanceof PathPatternError) return error.message;
  return `Unable to ${task}: ${errorReason(error)}.`;
}

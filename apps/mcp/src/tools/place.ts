import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import {
  ContentInspectError,
  ContentReadError,
  fileErrorCode,
  findNidoNestRoot,
  LinePastEndError,
  plainFileErrorReason,
} from "@nido/core";

/** Where a path really is. Core reads `path` from `folder`: the Nest, or else the folder itself. */
export type Place = { folder: string; path: string; inNest: boolean; isFolder: boolean };

/** Its message is a reason that can finish "Unable to read `…`: ". */
export class PlaceError extends Error {}

/** Follows symlinks, as any program of the account can. */
export async function placeAt(path: string): Promise<Place> {
  if (!isAbsolute(path)) throw new PlaceError("the path isn't absolute");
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
  if (error instanceof ContentReadError) return error.reason;
  if (error instanceof LinePastEndError) return `it has ${error.totalLines} lines`;
  if (error instanceof ContentInspectError && error.code === "not-found") return "not found";
  const code = fileErrorCode(error);
  if (code === "ENOENT" || code === "ENOTDIR") return "not found";
  return plainFileErrorReason(error);
}

import { join } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";

export type NestPlaceOwner =
  /** The account that owns the place: only it may add or remove Nests there. */
  | { kind: "owner"; id: number }
  /** There's no such place: the folder isn't set up as a Home. */
  | { kind: "none" }
  /** The system has no account IDs to compare, as on Windows, so nothing is checked. */
  | { kind: "unchecked" };

/**
 * The account that may add a Nest to the place or take one off. Today the place is a Home, so
 * that's the owner of `.nido/home.json`. When a Nest can be opened without a Home, only this
 * function changes.
 */
export async function nestPlaceOwner(
  homePath: string,
  options: { fs?: Pick<FileSystem, "stat">; platform?: NodeJS.Platform } = {},
): Promise<NestPlaceOwner> {
  const fs = options.fs ?? nodeFileSystem;
  const entry = await fs.stat(join(homePath, ".nido", "home.json"));
  if (!entry) return { kind: "none" };
  if ((options.platform ?? process.platform) === "win32" || entry.owner === undefined) {
    return { kind: "unchecked" };
  }
  return { kind: "owner", id: entry.owner };
}

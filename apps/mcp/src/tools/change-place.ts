import { realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  CreateItemError,
  findRegisteredNestAt,
  isMissingPathError,
  pageNamingFromSettings,
  placeOfPath,
  readSettings,
  refreshNestCatalog,
  type PlaceOfPath,
} from "@nido/core";
import { turnsIn } from "../nest-turn.js";
import { PlaceError } from "./place.js";
import { rootsIn } from "./roots.js";
import type { ToolContext } from "./tool.js";

/** The path isn't in a listed Nest, repository, or worktree. */
export class OutsideRootsError extends Error {}

/** A new item's folder doesn't exist. */
export class NoFolderError extends Error {
  constructor(readonly folder: string) {
    super(`The folder \`${folder}\` doesn't exist`);
  }
}

/** Something other than a folder has the path of a new item's folder. */
export class NotAFolderError extends Error {
  constructor(readonly path: string) {
    super(`\`${path}\` isn't a folder`);
  }
}

/** Pass `"Nest"` for tools that require a Nest path. */
export function requireAbsolute(path: string, root: "root" | "Nest" = "root"): void {
  if (!isAbsolute(path))
    throw new PlaceError(
      `the path is relative. Give an absolute path that starts with a ${root}'s path from \`list_roots\``,
    );
}

export async function placeOf(real: string, context: ToolContext): Promise<PlaceOfPath> {
  const place = await placeOfPath(real, await rootsIn(context));
  if (!place) throw new OutsideRootsError();
  return place;
}

/** Follows symlinks first, so a link can't lead a change out of the user's roots. */
export async function placeOfFile(
  path: string,
  context: ToolContext,
): Promise<{ place: PlaceOfPath; real: string; isFolder: boolean }> {
  requireAbsolute(path);
  const real = await realpath(path);
  const isFolder = (await stat(real)).isDirectory();
  return { place: await placeOf(real, context), real, isFolder };
}

/** The Nest or repository a new item in the folder `folder` belongs to. */
export async function placeInFolder(
  folder: string,
  name: string,
  context: ToolContext,
): Promise<{ place: PlaceOfPath; folder: string }> {
  // A folder can be a Nest or repository itself, so look from inside it.
  const place = await placeOf(join(folder, name), context);
  const end = place.path.lastIndexOf("/");
  return { place, folder: end === -1 ? "." : place.path.slice(0, end) };
}

/** Resolve symlinks in the existing part of the path and append any missing components. */
export async function followFolder(
  wanted: string,
): Promise<{ existing: string; real: string; folder: string }> {
  let existing = wanted;
  for (;;) {
    const real = await realpath(existing).catch((error: unknown) => {
      if (isMissingPathError(error) && existing !== dirname(existing)) return null;
      throw error;
    });
    if (real !== null) return { existing, real, folder: join(real, relative(existing, wanted)) };
    existing = dirname(existing);
  }
}

/** Checks the nearest existing folder first, so a path outside the roots says so. */
export async function placeOfNewItem(
  path: string,
  context: ToolContext,
): Promise<{ place: PlaceOfPath; folder: string; name: string }> {
  requireAbsolute(path);
  const wanted = resolve(path);
  const name = basename(wanted);
  const parent = dirname(wanted);
  // Keep the missing folders in the path, or it could look like a root itself.
  const { existing, real, folder } = await followFolder(parent);
  const found = await placeInFolder(folder, name, context);
  if (!(await stat(real)).isDirectory()) throw new NotAFolderError(existing);
  if (existing !== parent) throw new NoFolderError(parent);
  if (found.place.path === ".")
    throw new CreateItemError("name-taken", `\`${wanted}\` already exists`, "folder");
  return { ...found, name };
}

/**
 * The action context for a change in this place. A repository inside a Nest keeps its own rules,
 * but its changes still take the Nest's turn.
 */
export async function changeContext(
  { kind, root, nestRoot }: PlaceOfPath,
  { findHome, signal, maxWaitMs }: ToolContext,
) {
  const homePath = (await findHome()) ?? undefined;
  const settings = homePath && (await readSettings(homePath, { client: "cli" })).values;
  const shared = {
    folder: root,
    homePath,
    naming: settings ? pageNamingFromSettings(settings) : undefined,
    inTurn: turnsIn({ nestRoot, signal, maxWaitMs }),
  };
  return kind === "nest"
    ? { ...shared, nestRoot: root }
    : { ...shared, nestRoot: undefined, repositoryRoot: root };
}

/**
 * Refreshes the Nest catalog and clears its cached ID map after a saved change.
 * A refresh failure must not make the tool report that the change failed.
 */
export async function afterChange({ nestRoot }: PlaceOfPath, context: ToolContext): Promise<void> {
  if (nestRoot === null) return;
  await refreshNestCatalog(nestRoot, { source: "nido-operation" }).catch(() => null);
  await dropIdMaps([nestRoot], context);
}

/** The child process refreshes the catalogs, so the server only needs to clear its ID maps. */
export async function dropIdMaps(
  nestRoots: string[],
  { findHome, idMaps }: Pick<ToolContext, "findHome" | "idMaps">,
): Promise<void> {
  const homePath = await findHome().catch(() => null);
  if (homePath === null) return;
  for (const nestRoot of nestRoots) {
    const nest = await findRegisteredNestAt(homePath, nestRoot).catch(() => null);
    if (nest) idMaps.delete(nest.id);
  }
}

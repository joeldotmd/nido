import { rootsAction, runAction, type Root } from "@nido/core";
import { z } from "zod";
import { PlaceError, placeAt, type Place } from "./place.js";
import type { ToolContext } from "./tool.js";

/** `glob` and `grep` require exactly one of `root` and `path`. */
export const whereToLook = { root: z.string().optional(), path: z.string().optional() };

export async function loadRoots({ folder, findHome }: ToolContext): Promise<Root[]> {
  const homePath = (await findHome()) ?? undefined;
  const { roots } = await runAction(rootsAction, {}, { folder, homePath });
  return roots;
}

export async function rootsIn(context: ToolContext): Promise<Root[]> {
  try {
    return await loadRoots(context);
  } catch {
    throw new PlaceError("the list of roots couldn't be read. Call `list_roots` for details");
  }
}

export async function rootNamed(name: string, context: ToolContext): Promise<Root> {
  const root = (await rootsIn(context)).find((candidate) => candidate.name === name);
  if (!root)
    throw new PlaceError(`the root \`${name}\` isn't listed. Use \`list_roots\` to check the name`);
  return root;
}

export async function folderToSearch(
  { root, path }: { root?: string; path?: string },
  context: ToolContext,
): Promise<Place> {
  if ((root === undefined) === (path === undefined)) {
    throw new PlaceError(
      root === undefined
        ? "the search needs a starting folder. Give a `root` name or an absolute `path`"
        : "you supplied both `root` and `path`. Choose just one",
    );
  }
  const place = await placeAt(path ?? (await rootNamed(root ?? "", context)).path);
  if (!place.isFolder)
    throw new PlaceError("the path points to a file. Use `read_file` to read it");
  return place;
}

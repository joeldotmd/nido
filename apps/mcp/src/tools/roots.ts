import { rootsAction, runAction, type Root } from "@nido/core";
import { z } from "zod";
import { PlaceError, placeAt, type Place } from "./place.js";
import type { ToolContext } from "./tool.js";

/** `glob` and `grep` require exactly one of `root` and `path`. */
export const whereToLook = { root: z.string().optional(), path: z.string().optional() };

export async function rootsIn({ folder, findHome }: ToolContext): Promise<Root[]> {
  const homePath = (await findHome()) ?? undefined;
  const { roots } = await runAction(rootsAction, {}, { folder, homePath });
  return roots;
}

export async function rootNamed(name: string, context: ToolContext): Promise<Root> {
  const root = (await rootsIn(context)).find((candidate) => candidate.name === name);
  if (!root) throw new PlaceError(`there's no root named \`${name}\`. Use \`list_roots\``);
  return root;
}

export async function folderToSearch(
  { root, path }: { root?: string; path?: string },
  context: ToolContext,
): Promise<Place> {
  if ((root === undefined) === (path === undefined)) {
    throw new PlaceError("use either `root` or `path`");
  }
  const place = await placeAt(path ?? (await rootNamed(root ?? "", context)).path);
  if (!place.isFolder) throw new PlaceError("the path doesn't point to a folder");
  return place;
}

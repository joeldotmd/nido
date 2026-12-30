import {
  findItemById,
  findRegisteredNest,
  loadRegisteredNests,
  requireHomePath,
  type RegisteredNest,
} from "@nido/core";
import { danger } from "../ui/style.js";

/** The saved Home's Nest named `name` (`--nest` / `-n`), or an "Unable to …" error. */
export async function requireNamedNest(
  name: string,
  env: Record<string, string | undefined>,
): Promise<RegisteredNest> {
  const nest = await findRegisteredNest(await requireHomePath({ env }), name);
  if (!nest) throw new Error(`Unable to find a Nest named "${name}".`);
  return nest;
}

export type EnterNestDeps = {
  env: Record<string, string | undefined>;
  chdir(path: string): void;
  printError(line: string): void;
};

let enteredNest = false;

/** Whether `--nest` changed the current folder. */
export const hasEnteredNest = () => enteredNest;

/** Makes the named Nest's top folder the current one, so a command's paths start there. */
export async function enterNest(name: string, deps: EnterNestDeps): Promise<boolean> {
  try {
    deps.chdir((await requireNamedNest(name, deps.env)).rootPath);
    enteredNest = true;
    return true;
  } catch (error) {
    deps.printError(danger(error instanceof Error ? error.message : String(error)));
    return false;
  }
}

/** No Nest of the Home has a live item with the ID. Its message is the sentence people see. */
export class ItemIdNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ItemIdNotFoundError";
  }
}

/** Where the item with `id` is, in any Nest of the saved Home, or an "Unable to …" error. */
export async function requireItemById(
  id: string,
  env: Record<string, string | undefined>,
): Promise<{ nestRoot: string; path: string }> {
  const homePath = await requireHomePath({ env });
  const found = await findItemById(homePath, id);
  if ("missing" in found) {
    const seen = found.lastKnownPath ? ` It was last seen at \`${found.lastKnownPath}\`.` : "";
    throw new ItemIdNotFoundError(`Unable to find an item with ID "${id}".${seen}`);
  }
  const nest = (await loadRegisteredNests(homePath)).find((nest) => nest.id === found.nestId);
  if (!nest) throw new Error(`Unable to find the Nest of the item with ID "${id}".`);
  return { nestRoot: nest.rootPath, path: found.summary.path };
}

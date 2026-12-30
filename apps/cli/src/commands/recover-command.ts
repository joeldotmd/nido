import { findRegisteredNestAt, resolveHomePath } from "@nido/core";

export type NestNameDeps = { nestName?: (rootPath: string) => Promise<string | null> };

export async function savedHomeNestName(rootPath: string): Promise<string | null> {
  const homePath = await resolveHomePath({ env: process.env }).catch(() => null);
  if (!homePath) return null;
  return (await findRegisteredNestAt(homePath, rootPath).catch(() => null))?.slug ?? null;
}

/**
 * `nido recover <id>`, with `--nest` naming the Nest that holds the transfer or undo, so the
 * command works from any folder. `--nest` is left out if the saved Home doesn't list the Nest.
 */
export async function recoverCommand(
  id: string,
  nestRoot: string | null,
  deps: NestNameDeps,
): Promise<string> {
  const nest = nestRoot ? await (deps.nestName ?? savedHomeNestName)(nestRoot) : null;
  return nest ? `nido recover ${id} --nest ${nest}` : `nido recover ${id}`;
}

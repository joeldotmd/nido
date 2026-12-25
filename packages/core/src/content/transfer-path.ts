import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isNidoHome } from "./nido-roots.js";
import type { TransferFileSystem } from "./transfer-types.js";

/**
 * A Home's `.nido` (the one with `home.json`) isn't a Nest's, so the search stops there with null.
 * A file next to `nests/` is in no Nest, and no Nest sits above a Home.
 */
export async function findNestStateRoot(
  fs: TransferFileSystem,
  targetRootPath: string,
): Promise<string | null> {
  let current = resolve(targetRootPath);
  while (true) {
    const dotNido = await fs.stat(join(current, ".nido"));
    if (dotNido?.kind === "directory") return (await isNidoHome(current, fs)) ? null : current;
    if (dotNido?.kind === "symlink") return null;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function isPathInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!isAbsolute(rel) && !rel.startsWith(`..${sep}`) && rel !== "..");
}

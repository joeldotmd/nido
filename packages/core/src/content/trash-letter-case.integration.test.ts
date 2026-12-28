import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { refreshNestCatalog } from "./catalog.js";
import { moveToTrash } from "./trash.js";
import type { TrashFileSystem } from "./trash-state.js";
import { restoreFromTrash } from "./trash-restore.js";

const made: string[] = [];
afterEach(async () => {
  for (const root of made.splice(0)) await rm(root, { recursive: true, force: true });
});

/**
 * Simulate a case-insensitive disk under `root` by matching each part of the path against its
 * parent folder’s listing.
 */
function foldingFs(root: string): TrashFileSystem {
  const fold = (path: string) => {
    const inside = relative(root, path);
    if (inside.startsWith("..") || inside === "") return path;
    let at = root;
    for (const name of inside.split(sep)) {
      let names: string[] = [];
      try {
        names = readdirSync(at);
      } catch {
        // Not a folder (yet): the rest stays as written.
      }
      const same = names.find((listed) => listed.toLowerCase() === name.toLowerCase());
      at = join(at, names.includes(name) ? name : (same ?? name));
    }
    return at;
  };
  return new Proxy(nodeFileSystem, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => unknown).apply(
          target,
          args.map((arg) => (typeof arg === "string" ? fold(arg) : arg)),
        );
    },
  }) as TrashFileSystem;
}

describe("Letter case of the folders above a replaced item", () => {
  test("a restore with Replace reports the replaced item with its folder as listed now", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-trash-letter-case-"));
    made.push(root);
    await mkdir(join(root, ".nido"));
    await mkdir(join(root, "Photos"));
    await writeFile(join(root, "Photos", "a.txt"), "old");
    await refreshNestCatalog(root);
    const fs = foldingFs(root);

    // Trash `Photos/a.txt`, rename the folder to `photos`, and create a new `a.txt` there.
    const trashed = await moveToTrash(root, "Photos/a.txt", { authority: "local-cli", fs });
    await rename(join(root, "Photos"), join(root, "photos"));
    await writeFile(join(root, "photos", "a.txt"), "new");

    const restored = await restoreFromTrash(root, trashed.id, {
      authority: "local-cli",
      ifTaken: "replace",
      fs,
    });
    expect(restored.replaced?.path).toBe("photos/a.txt");
  });
});

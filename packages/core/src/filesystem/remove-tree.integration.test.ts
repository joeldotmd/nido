import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileErrorCode } from "./file-errors.js";
import { removeTree } from "./filesystem.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-remove-tree-"));
});

afterEach(async () => {
  await chmod(join(dir, "folder/locked"), 0o755).catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

/** A recursive remove that fails as macOS's does: `ENOTEMPTY`, whatever stopped it. */
const notEmpty = () =>
  Promise.reject(Object.assign(new Error("ENOTEMPTY: directory not empty"), { code: "ENOTEMPTY" }));

/** One entry in each folder, so the order a folder is listed in doesn't matter. */
async function folder() {
  const path = join(dir, "folder");
  await mkdir(join(path, "locked/inner"), { recursive: true });
  await writeFile(join(path, "locked/inner/a.txt"), "a");
  return path;
}

describe("removeTree", () => {
  test("removes a folder and what it holds, and a path with nothing there", async () => {
    const path = await folder();
    await removeTree(path);
    await removeTree(path);
    expect(await readdir(dir)).toEqual([]);
  });

  test("finishes one item at a time when the recursive remove fails", async () => {
    const path = await folder();
    await removeTree(path, notEmpty);
    expect(await readdir(dir)).toEqual([]);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "answers the real reason when an item can't be removed, not the recursive remove's",
    async () => {
      const path = await folder();
      await chmod(join(path, "locked"), 0o555);

      const error = await removeTree(path, notEmpty).catch((caught: unknown) => caught);

      // `a.txt` goes; `inner` can't leave the read-only `locked`.
      expect(fileErrorCode(error)).toBe("EACCES");
      expect(await readdir(join(path, "locked"))).toEqual(["inner"]);
      expect(await readdir(join(path, "locked/inner"))).toEqual([]);
    },
  );
});

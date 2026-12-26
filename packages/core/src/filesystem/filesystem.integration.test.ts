import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "./filesystem.js";

let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-filesystem-"));
  await writeFile(join(root, "notes.md"), "# Notes\n");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("a path under a file", () => {
  // Linux and macOS give ENOTDIR here, and Windows a missing path: either way nothing is there.
  test("has nothing at it, one level down or several", async () => {
    for (const path of ["notes.md/plan.md", "notes.md/a/b/plan.md"]) {
      expect(await nodeFileSystem.stat(join(root, path))).toBeNull();
      expect(await nodeFileSystem.describe(join(root, path))).toBeNull();
    }
    expect((await nodeFileSystem.stat(join(root, "notes.md")))?.kind).toBe("file");
  });
});

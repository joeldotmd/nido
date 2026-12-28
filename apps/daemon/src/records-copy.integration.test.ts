import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireCatalogLock,
  catalogLockPath,
  createId,
  nestChangesPath,
  takeNestTurn,
} from "@nido/core";
import { copyNestRecords, recordsCopiesFolder } from "./records-copy.js";

let root: string | undefined;

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

async function homeWithNests(): Promise<{ home: string; stateDir: string; ids: string[] }> {
  root = await mkdtemp(join(tmpdir(), "nido-records-copy-"));
  const home = join(root, "nido");
  const ids = [createId(), createId()];
  const nests = ids.map((id, index) => ({
    id,
    slug: `nest-${index}`,
    path: `nests/nest-${index}`,
  }));
  await mkdir(join(home, ".nido"), { recursive: true });
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));
  for (const [index, id] of ids.entries()) {
    await mkdir(join(home, "nests", `nest-${index}`, ".nido", "catalog"), { recursive: true });
    await writeFile(join(home, "nests", `nest-${index}`, ".nido", "catalog", "index.json"), id);
  }
  return { home, stateDir: join(root, "state"), ids };
}

describe("copyNestRecords", () => {
  test("copies each Nest's .nido into the state folder, one folder per Nest", async () => {
    const { home, stateDir, ids } = await homeWithNests();
    const copy = await copyNestRecords(home, stateDir, new Date("2026-11-22T10:00:00.000Z"));
    expect(copy).toBe(join(recordsCopiesFolder(stateDir), "2026-11-22T10-00-00.000Z"));
    expect((await readdir(copy)).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      expect(await readFile(join(copy, id, "catalog", "index.json"), "utf8")).toBe(id);
    }
  });

  test("waits for a catalog refresh in progress, and leaves its lock out of the copy", async () => {
    const { home, stateDir, ids } = await homeWithNests();
    const nest = join(home, "nests", "nest-0");
    const release = await acquireCatalogLock(nest);
    let released = false;
    setTimeout(() => {
      released = true;
      void release();
    }, 300);
    const copy = await copyNestRecords(home, stateDir);
    expect(released).toBe(true);
    const relative = catalogLockPath(nest).slice(join(nest, ".nido").length);
    expect(existsSync(join(copy, ids[0] ?? "", relative))).toBe(false);
    expect(existsSync(join(copy, ids[0] ?? "", "catalog", "index.json"))).toBe(true);
  });

  test("leaves the tickets of running changes out of the copy", async () => {
    const { home, stateDir, ids } = await homeWithNests();
    const nest = join(home, "nests", "nest-0");
    const turn = await takeNestTurn(nest, { kind: "alone" }, { what: "change" });
    try {
      expect(existsSync(nestChangesPath(nest))).toBe(true);
      const copy = await copyNestRecords(home, stateDir);
      expect(await readdir(join(copy, ids[0] ?? "", "catalog"))).toEqual(["index.json"]);
    } finally {
      await turn.release();
    }
  });

  test("says which Nest it couldn't back up, and why", async () => {
    const { home, stateDir } = await homeWithNests();
    const release = await acquireCatalogLock(join(home, "nests", "nest-1"));
    try {
      await expect(copyNestRecords(home, stateDir, new Date(), 100)).rejects.toThrow(
        new Error(
          "Unable to back up the .nido folder in Nest (nest-1), so the dev build didn't start: its catalog stayed busy.",
        ),
      );
    } finally {
      await release();
    }
  });

  test("keeps the newest three copies", async () => {
    const { home, stateDir } = await homeWithNests();
    for (const hour of [10, 11, 12, 13]) {
      await copyNestRecords(home, stateDir, new Date(`2026-11-22T${hour}:00:00.000Z`));
    }
    expect((await readdir(recordsCopiesFolder(stateDir))).sort()).toEqual([
      "2026-11-22T11-00-00.000Z",
      "2026-11-22T12-00-00.000Z",
      "2026-11-22T13-00-00.000Z",
    ]);
  });
});

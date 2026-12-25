import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { bunCacheFor, folderSize } from "./runner-cache-cleanup.js";

// A fake runner cache on real folders: `bunCacheFor` must only ever remove old generations.
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

const hour = 3_600_000;
const now = 1_800_000_000_000;
const limits = { limitBytes: 3_000, replacedMs: hour };

/** A temp folder holding a cache root, a file next to it and a browser build. */
function fakeCache() {
  const parent = mkdtempSync(path.join(tmpdir(), "runner-cache-cleanup-"));
  folders.push(parent);
  const root = path.join(parent, "nido-ci");
  mkdirSync(path.join(root, "ms-playwright", "chromium-1254"), { recursive: true });
  writeFileSync(path.join(parent, "outside.txt"), "keep me");
  return { parent, root };
}

/** A Bun cache generation holding `bytes` bytes. */
function generation(root: string, name: string, bytes: number) {
  mkdirSync(path.join(root, name, "react@19.0.0@@@1"), { recursive: true });
  writeFileSync(path.join(root, name, "react@19.0.0@@@1", "index.js"), "x".repeat(bytes));
}

const run = async (root: string, at = now) => {
  const lines: string[] = [];
  const folder = await bunCacheFor(root, limits, (line) => lines.push(line), at);
  return { folder: path.basename(folder), lines };
};

describe("bunCacheFor", () => {
  test("starts the first generation", async () => {
    const { root } = fakeCache();
    expect(await run(root)).toEqual({
      folder: `bun-${now}`,
      lines: [`Started the Bun cache bun-${now}.`],
    });
    expect(existsSync(path.join(root, `bun-${now}`))).toBe(true);
  });

  test("keeps using the newest generation under its limit", async () => {
    const { root } = fakeCache();
    generation(root, "bun-100", 500);
    generation(root, `bun-${now - 5_000}`, 3_000);
    const { folder, lines } = await run(root);
    expect(folder).toBe(`bun-${now - 5_000}`);
    expect(lines).toEqual([`The Bun cache bun-${now - 5_000} uses 0.00 GB of its 0.00 GB limit.`]);
    // Replaced only 5s ago: a job may still be installing from it.
    expect(existsSync(path.join(root, "bun-100"))).toBe(true);
  });

  test("starts a new generation over the limit and keeps the old one for now", async () => {
    const { root } = fakeCache();
    generation(root, "bun-100", 3_001);
    const { folder, lines } = await run(root);
    expect(folder).toBe(`bun-${now}`);
    expect(lines[0]).toStartWith("The Bun cache bun-100 uses 0.00 GB, over its 0.00 GB limit");
    expect(existsSync(path.join(root, "bun-100", "react@19.0.0@@@1", "index.js"))).toBe(true);
  });

  test("removes a generation replaced over an hour ago, and nothing else", async () => {
    const { parent, root } = fakeCache();
    generation(root, "bun-100", 10);
    generation(root, `bun-${now - hour - 1}`, 10);
    generation(root, `bun-${now - 60_000}`, 10);
    // A symlink inside is removed itself; what it points to stays.
    symlinkSync(path.join(parent, "outside.txt"), path.join(root, "bun-100", "link"));
    const { folder, lines } = await run(root);
    expect(folder).toBe(`bun-${now - 60_000}`);
    expect(readdirSync(root).sort()).toEqual([
      `bun-${now - hour - 1}`,
      `bun-${now - 60_000}`,
      "ms-playwright",
    ]);
    expect(lines[0]).toMatch(/^Removed bun-100: a newer Bun cache replaced it \d+ minutes ago\.$/);
    expect(readFileSync(path.join(parent, "outside.txt"), "utf8")).toBe("keep me");
    expect(existsSync(path.join(root, "ms-playwright", "chromium-1254"))).toBe(true);
  });

  test("treats the plain bun folder from before generations as the oldest", async () => {
    const { root } = fakeCache();
    generation(root, "bun", 10);
    expect((await run(root)).folder).toBe("bun");
    generation(root, `bun-${now}`, 10);
    expect((await run(root, now + hour + 1)).lines[0]).toStartWith("Removed bun: ");
    expect(existsSync(path.join(root, "bun"))).toBe(false);
  });

  test("finishes a removal nothing has touched for an hour", async () => {
    const { root } = fakeCache();
    const leftover = path.join(root, "removing-bun-100");
    mkdirSync(path.join(leftover, "bun-100", "half"), { recursive: true });
    const untouched = new Date(now - hour - 1);
    utimesSync(leftover, untouched, untouched);
    const { lines } = await run(root);
    expect(existsSync(leftover)).toBe(false);
    expect(lines[0]).toBe("Removed removing-bun-100, left over from an earlier cleanup.");
  });

  test("leaves another job's removal in progress alone", async () => {
    const { root } = fakeCache();
    const inProgress = path.join(root, "removing-bun-100");
    mkdirSync(path.join(inProgress, "bun-100"), { recursive: true });
    const justNow = new Date(now - 1_000);
    utimesSync(inProgress, justNow, justNow);
    await run(root);
    expect(existsSync(path.join(inProgress, "bun-100"))).toBe(true);
  });

  test("lets jobs that start together share or start generations without errors", async () => {
    const { root } = fakeCache();
    generation(root, "bun-100", 3_001);
    const results = await Promise.all(Array.from({ length: 6 }, () => run(root)));
    expect(new Set(results.map((result) => result.folder))).toEqual(new Set([`bun-${now}`]));
    expect(
      results.flatMap((result) => result.lines).some((line) => line.startsWith("Unable")),
    ).toBe(false);
  });
});

test("two jobs removing the same old generation both go on quietly", async () => {
  const { root } = fakeCache();
  generation(root, "bun-100", 10);
  generation(root, `bun-${now - 2 * hour}`, 10);
  const results = await Promise.all([run(root), run(root)]);
  expect(existsSync(path.join(root, "bun-100"))).toBe(false);
  const lines = results.flatMap((result) => result.lines);
  expect(lines.filter((line) => line.startsWith("Removed bun-100"))).toHaveLength(1);
  expect(lines.some((line) => line.startsWith("Unable"))).toBe(false);
});

test("folderSize adds up the files", async () => {
  const { root } = fakeCache();
  generation(root, "bun-1", 3_000);
  // More files than one batch of lookups.
  for (let index = 0; index < 150; index += 1) {
    writeFileSync(path.join(root, "bun-1", `file-${index}`), "xx");
  }
  expect(await folderSize(path.join(root, "bun-1"))).toBe(3_300);
  expect(await folderSize(path.join(root, "missing"))).toBe(0);
});

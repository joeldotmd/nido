import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { canLockFolders } from "../testing/index.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { readNestCatalog } from "./catalog-items.js";
import type { ItemSearchPlace, ItemSearchQuery } from "./item-search.js";
import { searchItemText, type ItemTextSearchOptions } from "./item-text-search.js";
import type { TextQuery } from "./text-search.js";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-item-text-"));
  await mkdir(join(root, ".nido"));
  const files: Record<string, string> = {
    "garden/page.md": "beans\n",
    "garden/beans/page.md": "beans\n",
    "garden/list.txt": "beans\n",
    "garden-plan.md": "beans\n",
    "shed/page.md": `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n  role: project\n---\nbeans\n`,
    ".secret/a.txt": "beans\n",
    "logs/a.log": "beans\n",
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function search(
  place: ItemSearchPlace,
  items: ItemSearchQuery | null = null,
  options: ItemTextSearchOptions = {},
  query: TextQuery = { text: "beans" },
) {
  const found = await searchItemText(place, items, query, options);
  if (found.status !== "ready") return found;
  const paths: string[] = [];
  for await (const result of found.results) {
    if (result.kind === "summary") return { paths, summary: result };
    paths.push(result.path);
  }
  throw new Error("The text search ended without a summary.");
}

const ALL = [
  "garden/page.md",
  "garden/beans/page.md",
  "garden/list.txt",
  "garden-plan.md",
  "logs/a.log",
  "shed/page.md",
];

const PLACES: [string, () => ItemSearchPlace][] = [
  ["a Nest", () => ({ nest: root })],
  ["another folder", () => ({ folder: root })],
];

describe.each(PLACES)("text search in %s", (_name, place) => {
  test("searches every visible file once, in tree order", async () => {
    expect(await search(place())).toMatchObject({ paths: ALL, summary: { matches: 6, cutBy: [] } });
    const hidden = {
      hideDotfiles: false,
      hideGitIgnored: false,
      patterns: ["logs"],
      showHidden: false,
    };
    const { paths } = (await search(place(), null, { hidden })) as { paths: string[] };
    expect(paths).toContain(".secret/a.txt");
    expect(paths).not.toContain("logs/a.log");
  });

  test("searches nested pages only if they also match the filter", async () => {
    expect(await search(place(), { name: "GARDEN" })).toMatchObject({
      paths: ["garden/page.md", "garden-plan.md"],
    });
    expect(await search(place(), { name: " " })).toMatchObject({ paths: [] });
    expect(await search(place(), { pattern: "garden/*", caseSensitive: false })).toMatchObject({
      paths: ["garden/beans/page.md", "garden/list.txt"],
    });
  });

  test("filters files by item type", async () => {
    const typed = async (...types: NonNullable<ItemTextSearchOptions["types"]>) =>
      search(place(), null, { types });
    expect(await typed("project")).toMatchObject({ paths: ["shed/page.md"] });
    expect(await typed("markdown", "file")).toMatchObject({
      paths: ["garden/list.txt", "garden-plan.md", "logs/a.log"],
    });
    expect(await typed("page")).toMatchObject({
      paths: ["garden/page.md", "garden/beans/page.md", "garden-plan.md", "shed/page.md"],
    });
    expect(await typed("folder")).toMatchObject({ paths: [] });
  });

  test("leaves out symlinks", async () => {
    await symlink(join(root, "logs"), join(root, "beans-link"), "junction");
    expect(await search(place(), { name: "beans-link" })).toMatchObject({
      paths: [],
      summary: { unreadable: [] },
    });
  });

  test("reports empty search text and invalid path patterns separately", async () => {
    expect(await search(place(), null, {}, { text: "" })).toEqual({
      status: "invalid-text",
      problem: "empty",
    });
    expect(await search(place(), { pattern: "[a*", caseSensitive: false })).toEqual({
      status: "invalid-pattern",
      problem: "unclosed-bracket",
    });
  });
});

test("reports when the folder scan reaches its entry limit", async () => {
  expect(await search({ folder: root, maxEntries: 2 })).toMatchObject({
    summary: { cutBy: ["entries"] },
  });
});

test("reports a timeout or cancellation while listing items", async () => {
  const slow = {
    ...nodeFileSystem,
    readEntries: (path: string) => sleep(1_000).then(() => nodeFileSystem.readEntries(path)),
  };
  const started = performance.now();
  const found = await search({ folder: root }, null, { fs: slow, maxTimeMs: 20 });
  expect(performance.now() - started).toBeLessThan(900);
  expect(found).toMatchObject({ paths: [], summary: { cutBy: ["time"] } });
  const canceled = await search({ folder: root, signal: AbortSignal.abort() });
  expect(canceled).toMatchObject({ paths: [], summary: { cutBy: ["signal"] } });
});

test("reports a deleted file as unreadable if the catalog still lists it", async () => {
  const catalog = await readNestCatalog(root);
  await rm(join(root, "logs/a.log"));
  expect(await search({ nest: root }, { name: "a.log" }, { catalog })).toMatchObject({
    summary: { unreadable: [{ path: "logs/a.log", reason: "it doesn't exist" }] },
  });
});

test.skipIf(!canLockFolders)(
  "counts unreadable folders only if visible, with or without an index",
  async () => {
    const locked = ["private", ".cache"].map((name) => join(root, name));
    for (const folder of locked) await mkdir(folder, { mode: 0o000 });
    await mkdir(join(root, "empty"));
    try {
      const expected = { paths: ALL, summary: { unreadableFolders: 1 } };
      expect(await search({ nest: root })).toMatchObject(expected);
      await refreshNestCatalog(root);
      expect(await search({ nest: root })).toMatchObject(expected);
    } finally {
      for (const folder of locked) await chmod(folder, 0o755);
    }
  },
);

test("writes nothing into a folder outside a Nest", async () => {
  const before = await readdir(root);
  await search({ folder: root });
  expect(await readdir(root)).toEqual(before);
});

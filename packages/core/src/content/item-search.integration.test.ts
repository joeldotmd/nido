import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { withUnreadable } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import {
  findItems,
  type ItemSearchOptions,
  type ItemSearchPlace,
  type ItemSearchQuery,
} from "./item-search.js";
import { findItemsByName } from "./name-search.js";
import { createNidoPageDocument } from "./page-metadata.js";

let dir = "";
let nest: SampleNest;
let shop = "";

async function write(path: string, text = ""): Promise<void> {
  await mkdir(join(shop, path, ".."), { recursive: true });
  await writeFile(join(shop, path), text);
}

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-item-search-")));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  shop = join(dir, "seed-shop");
  await mkdir(shop);
  await writeGitRepository(shop);
  await write(".gitignore", "coverage/\n");
  await write(".github/stock.yml");
  await write("coverage/stock.js");
  await write("scripts/stock.js");
  await write("scripts/restock.js");
  await write("src/cart.ts", "export {};\n");
  await write("src/shop/checkout.ts");
  await write("docs/stock/page.md", createNidoPageDocument(createId(), "# Stock\n"));
  await write("docs/readme.md");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function search(
  place: ItemSearchPlace,
  query: ItemSearchQuery,
  options: ItemSearchOptions = {},
) {
  const found = await findItems(place, query, options);
  if (found.status !== "found") throw new Error(`Unusable pattern: ${found.problem}`);
  return found;
}

const pattern = (text: string): ItemSearchQuery => ({ pattern: text, caseSensitive: true });
const paths = ({ items }: { items: { path: string }[] }) => items.map((item) => item.path);

describe("finding items in a Nest", () => {
  test("returns the same items and truncation flag as findItemsByName", async () => {
    const choices: ItemSearchOptions[] = [
      {},
      { limit: 2 },
      { types: ["page"] },
      { hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true } },
    ];
    for (const options of choices) {
      const { items, truncated } = await search({ nest: nest.path }, { name: "notes" }, options);
      expect({ items, truncated }).toEqual(await findItemsByName(nest.path, "notes", options));
    }
  });

  test("matches page folders by path and excludes their page.md files", async () => {
    const place = { nest: nest.path };
    expect(paths(await search(place, pattern("projects/*/notes")))).toEqual([
      "projects/general-project/notes",
    ]);
    expect(paths(await search(place, pattern("notes*")))).toEqual([
      "areas/notes",
      "projects/general-project/notes",
      "resources/notes",
      "inbox/notes.log",
      "resources/samples/notes.txt",
    ]);
    expect(paths(await search(place, pattern("page.md")))).toEqual([]);
    expect(paths(await search(place, pattern("old-project")))).toEqual([]);
    expect(paths(await search(place, pattern("notes*"), { types: ["page"] }))).toEqual([
      "areas/notes",
      "resources/notes",
    ]);
  });
});

describe("finding items without a Nest catalog", () => {
  test("ranks exact names before prefixes and substrings and skips hidden files", async () => {
    const found = await search({ folder: shop }, { name: "STOCK" });
    expect(paths(found)).toEqual(["docs/stock", "scripts/stock.js", "scripts/restock.js"]);
    expect(found).toMatchObject({ truncated: false, unreadable: 0, stopped: null });
    expect(found.items.map(({ kind, name, id }) => [kind, name, id])).toEqual([
      ["page", "stock", null],
      ["file", "stock.js", null],
      ["file", "restock.js", null],
    ]);
    expect(paths(await search({ folder: shop }, { name: " " }))).toEqual([]);
  });

  test("marks ignored files when they appear in pattern results", async () => {
    const place = { folder: shop };
    expect(paths(await search(place, pattern("src/**/*.ts")))).toEqual([
      "src/cart.ts",
      "src/shop/checkout.ts",
    ]);
    expect(paths(await search(place, pattern("*.md")))).toEqual(["docs/readme.md"]);
    const shown = await search(place, pattern("*.js"), { hidden: DEFAULT_HIDDEN_RULES });
    expect(shown.items.map((item) => [item.path, item.hidden.gitIgnored])).toEqual([
      ["scripts/restock.js", false],
      ["coverage/stock.js", true],
      ["scripts/stock.js", false],
    ]);
  });

  test("counts only matching types toward the result limit", async () => {
    const place = { folder: shop };
    expect(paths(await search(place, pattern("*"), { types: ["folder"] }))).toEqual([
      "docs",
      "scripts",
      "src/shop",
      "src",
    ]);
    const pages = await search(place, pattern("*"), { types: ["page"], limit: 2 });
    expect([paths(pages), pages.truncated]).toEqual([["docs/stock", "docs/readme.md"], false]);
    const one = await search(place, pattern("*"), { types: ["page"], limit: 1 });
    expect([paths(one), one.truncated]).toEqual([["docs/stock"], true]);
  });

  test("sorts by modification time before limiting which files to read", async () => {
    const folder = join(dir, "dated");
    await mkdir(folder);
    for (const [index, name] of ["c.md", "a.md", "b.md"].entries()) {
      await writeFile(join(folder, name), "Text\n");
      const time = new Date(Date.UTC(2026, 0, index + 1));
      await utimes(join(folder, name), time, time);
    }
    const read: string[] = [];
    const fs = {
      ...nodeFileSystem,
      readText: (path: string) => {
        read.push(relative(folder, path).split(sep).join("/"));
        return nodeFileSystem.readText(path);
      },
      readByteChunks: (path: string) => {
        read.push(relative(folder, path).split(sep).join("/"));
        return nodeFileSystem.readByteChunks(path);
      },
    };
    const sortOrder = { by: "modified", direction: "descending", folders: "first" } as const;
    const found = await search({ folder }, pattern("*.md"), { sortOrder, limit: 2, fs });
    expect([paths(found), found.truncated]).toEqual([["b.md", "a.md"], true]);
    expect(read.sort()).toEqual(["a.md", "b.md"]);
  });

  test("reports unreadable folders, entry limits, and cancellation", async () => {
    const place = { folder: shop };
    const fs = withUnreadable({ folder: join(shop, "scripts") });
    const locked = await search(place, { name: "stock" }, { fs });
    expect([paths(locked), locked.unreadable]).toEqual([["docs/stock"], 1]);
    const cut = await search({ folder: shop, maxEntries: 3 }, { name: "stock" });
    expect([paths(cut), cut.stopped]).toEqual([["docs/stock"], "limit"]);
    const stopped = await search({ folder: shop, signal: AbortSignal.abort() }, { name: "stock" });
    expect([paths(stopped), stopped.stopped]).toEqual([[], "signal"]);
  });

  test("stops reading matches when a folder search is canceled", async () => {
    const folder = join(dir, "canceled");
    await mkdir(folder);
    for (let index = 0; index < 20; index += 1) {
      await writeFile(join(folder, `${index}.md`), "Text\n");
    }
    const sortOrder = { by: "modified", direction: "ascending", folders: "first" } as const;
    for (const options of [{ types: ["project" as const] }, { sortOrder }]) {
      const controller = new AbortController();
      let described = 0;
      const fs = {
        ...nodeFileSystem,
        describe: (path: string) => {
          described += 1;
          controller.abort();
          return nodeFileSystem.describe(path);
        },
      };
      const place = { folder, signal: controller.signal };
      const found = await search(place, pattern("*.md"), { ...options, fs });
      expect(found.stopped).toBe("signal");
      expect(described).toBeLessThan(10);
    }
  });

  test("skips a page deleted just before the search reads its text", async () => {
    const folder = join(dir, "deleting");
    await mkdir(folder);
    for (const name of ["a.md", "b.md"]) await writeFile(join(folder, name), "Text\n");
    const fs = {
      ...nodeFileSystem,
      describe: async (path: string) => {
        const details = await nodeFileSystem.describe(path);
        if (path === join(folder, "a.md")) await rm(path, { force: true });
        return details;
      },
    };
    expect(paths(await search({ folder }, pattern("*.md"), { fs }))).toEqual(["b.md"]);
  });

  test("reports an unclosed bracket and rejects a zero result limit", async () => {
    expect(await findItems({ folder: shop }, pattern("src/[ab*"))).toEqual({
      status: "invalid-pattern",
      problem: "unclosed-bracket",
    });
    await expect(findItems({ folder: shop }, pattern("*"), { limit: 0 })).rejects.toThrow(
      RangeError,
    );
  });
});

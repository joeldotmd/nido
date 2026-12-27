import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { readNestCatalog } from "./catalog-items.js";
import { findItemsByName } from "./name-search.js";
import { pageFolders } from "./page-folders.js";
import { listPagesByFolder } from "./pages.js";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-page-folders-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  // A Collection with a one-file item, and a folder page beside it that isn't a Collection.
  await mkdir(join(nest.path, "areas", "tasks"));
  await writeFile(
    join(nest.path, "areas", "tasks", "page.md"),
    "---\ntitle: Tasks\nnido:\n  schema: nido.page.v1\n  collection:\n    fields: {}\n---\n",
  );
  await writeFile(
    join(nest.path, "areas", "tasks", "fix-login.md"),
    "---\ntitle: Fix login\n---\n",
  );
  // A plain folder in the Collection: what's inside it isn't an item of the Collection.
  await mkdir(join(nest.path, "areas", "tasks", "drafts"));
  await writeFile(join(nest.path, "areas", "tasks", "drafts", "idea.md"), "An idea.\n");
  await mkdir(join(nest.path, "areas", "trip"));
  await writeFile(join(nest.path, "areas", "trip", "page.md"), "---\ntitle: Trip\n---\n");
  await writeFile(join(nest.path, "areas", "trip", "packing-list.md"), "Socks.\n");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const catalogNow = () => readNestCatalog(nest.path, undefined, { fresh: true });

describe("Pages and the folders that lead to one", () => {
  test("hold a one-file item of a Collection, and no other Markdown file", async () => {
    const pages = await pageFolders(nest.path, await catalogNow());
    expect(pages.has("areas/tasks")).toBe(true);
    expect(pages.has("areas/tasks/fix-login.md")).toBe(true);
    expect(pages.has("areas/tasks/drafts")).toBe(false);
    expect(pages.has("areas/tasks/drafts/idea.md")).toBe(false);
    expect(pages.has("areas/trip")).toBe(true);
    expect(pages.has("areas/trip/packing-list.md")).toBe(false);
    expect(pages.has("inbox/quick-note.md")).toBe(false);
  });

  test("put a one-file item in the pages list, and leave other Markdown files out", async () => {
    const catalog = await catalogNow();
    const groups = await listPagesByFolder(nest.path, {
      catalog,
      pagesOnly: await pageFolders(nest.path, catalog),
    });
    const listed = groups.flatMap((group) => group.pages.map((page) => page.path));
    expect(listed).toContain("areas/tasks/fix-login.md");
    expect(listed).not.toContain("areas/tasks/drafts/idea.md");
    expect(listed).not.toContain("areas/trip/packing-list.md");
    expect(listed).not.toContain("inbox/quick-note.md");
  });

  test("let the page search find a one-file item by its title, and no other Markdown file", async () => {
    const catalog = await catalogNow();
    const options = { catalog, pagesOnly: await pageFolders(nest.path, catalog) };
    const found = async (query: string) =>
      (await findItemsByName(nest.path, query, options)).items.map((item) => item.path);
    expect(await found("fix login")).toEqual(["areas/tasks/fix-login.md"]);
    expect(await found("idea")).toEqual([]);
    expect(await found("packing-list")).toEqual([]);
    expect(await found("quick-note")).toEqual([]);
  });

  test("hold a Markdown file in the Nest's top folder only when that folder is a Collection", async () => {
    const root = join(dir, "top");
    await mkdir(join(root, ".nido"), { recursive: true });
    await writeFile(join(root, "top.md"), "---\ntitle: Sign in bug\n---\n");
    const listed = async () => {
      const catalog = await readNestCatalog(root, undefined, { fresh: true });
      const options = { catalog, pagesOnly: await pageFolders(root, catalog) };
      const groups = await listPagesByFolder(root, options);
      const { items } = await findItemsByName(root, "sign in", options);
      return {
        listed: groups.flatMap((group) => group.pages.map((page) => page.path)),
        found: items.map((item) => item.path),
      };
    };
    const top = (collection: string) =>
      writeFile(join(root, "page.md"), `---\nnido:\n  schema: nido.page.v1\n${collection}---\n`);
    expect((await listed()).listed).not.toContain("top.md");
    await top("");
    expect((await listed()).listed).not.toContain("top.md");
    await top("  collection: {}\n");
    const now = await listed();
    expect(now.listed).toContain("top.md");
    expect(now.found).toEqual(["top.md"]);
  });
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { readNestCatalog } from "./catalog-items.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import { findItemsByName, type NameSearchOptions } from "./name-search.js";
import { pageFolders } from "./page-folders.js";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-name-search-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  await writeFile(join(nest.path, "inbox", "Résumé draft.txt"), "Draft.\n");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const paths = (items: { path: string }[]) => items.map((item) => item.path);

describe("finding items by name", () => {
  test("ranks exact names, then names starting with the query, then the rest", async () => {
    const { items, truncated } = await findItemsByName(nest.path, "NOTES");
    expect(paths(items)).toEqual([
      // Exact, folders first: two Pages and a folder, by name.
      "areas/notes",
      "projects/general-project/notes",
      "resources/notes",
      // Starts with the query.
      "inbox/notes.log",
      "resources/samples/notes.txt",
    ]);
    expect(truncated).toBe(false);
  });

  test("ignores case and accents", async () => {
    const { items } = await findItemsByName(nest.path, "resume");
    expect(paths(items)).toEqual(["inbox/Résumé draft.txt"]);
    expect(items[0]).toMatchObject({ kind: "file", size: 7 });
  });

  test("applies the hidden-file rules, and never returns what's inside .git or .nido", async () => {
    expect(paths((await findItemsByName(nest.path, "old-project")).items)).toEqual([]);
    expect(paths((await findItemsByName(nest.path, "HEAD")).items)).toEqual([]);
    expect(paths((await findItemsByName(nest.path, "nest.json")).items)).toEqual([]);

    const peek = { hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true } };
    expect((await findItemsByName(nest.path, "old-project", peek)).items[0]).toMatchObject({
      path: ".archive/old-project",
      hidden: { revealedBy: "dotfile" },
    });
    expect(paths((await findItemsByName(nest.path, "HEAD", peek)).items)).toEqual([]);
  });

  test("marks Git-ignored items and hides them when the rules say so", async () => {
    const { items } = await findItemsByName(nest.path, "left-pad");
    expect(items[0]).toMatchObject({
      path: "code/app/node_modules/left-pad",
      hidden: { gitIgnored: true, revealedBy: null },
    });
    const hiding = { hidden: { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: true } };
    expect((await findItemsByName(nest.path, "left-pad", hiding)).items).toEqual([]);
  });

  test("stops at the limit, keeping the best matches", async () => {
    const { items, truncated } = await findItemsByName(nest.path, "notes", { limit: 2 });
    expect(paths(items)).toEqual(["areas/notes", "projects/general-project/notes"]);
    expect(truncated).toBe(true);
  });

  test("finds only the types asked for, before the limit", async () => {
    const found = async (query: string, options: Parameters<typeof findItemsByName>[2]) =>
      paths((await findItemsByName(nest.path, query, options)).items);
    expect(await found("notes", { types: ["page"] })).toEqual(["areas/notes", "resources/notes"]);
    expect(await found("notes", { types: ["folder", "file"] })).toEqual([
      "projects/general-project/notes",
      "inbox/notes.log",
      "resources/samples/notes.txt",
    ]);
    expect(await found("project", { types: ["project"] })).toEqual([
      "projects/general-project",
      "projects/software-project",
    ]);
    // The best match is a Page, so a limit applied before the type would find no file.
    const limited = await findItemsByName(nest.path, "notes", { types: ["file"], limit: 1 });
    expect(paths(limited.items)).toEqual(["inbox/notes.log"]);
    expect(limited.truncated).toBe(true);
  });

  test("excludes files and single-file pages before applying the result limit", async () => {
    await writeFile(join(nest.path, "inbox", "projects.md"), "# Projects\n");
    try {
      // A page in folder form can hold items; a page that is one file can't.
      const holders = await findItemsByName(nest.path, "projects", { canContain: true });
      expect(paths(holders.items)).toEqual(["projects"]);
      const found = await findItemsByName(nest.path, "notes", { canContain: true });
      expect(paths(found.items)).toEqual([
        "areas/notes",
        "projects/general-project/notes",
        "resources/notes",
      ]);
      expect(found.truncated).toBe(false);
      const pages = await findItemsByName(nest.path, "projects", {
        canContain: true,
        types: ["page"],
      });
      expect(paths(pages.items)).toEqual([]);
      // Both names match. Without filtering first, the file could take the only result slot.
      const limited = await findItemsByName(nest.path, "projects", { canContain: true, limit: 1 });
      expect(paths(limited.items)).toEqual(["projects"]);
      expect(limited.truncated).toBe(false);
    } finally {
      await rm(join(nest.path, "inbox", "projects.md"));
    }
  });

  test("leaves out an item and its contents before applying the result limit", async () => {
    const found = await findItemsByName(nest.path, "notes", {
      canContain: true,
      outside: "areas",
      limit: 1,
    });
    // `areas/notes` ranks first. Applying the limit before excluding `areas` would leave no results.
    expect(paths(found.items)).toEqual(["projects/general-project/notes"]);
    expect(found.truncated).toBe(true);
    const itself = { canContain: true, outside: "areas/notes" };
    expect(paths((await findItemsByName(nest.path, "notes", itself)).items)).toEqual([
      "projects/general-project/notes",
      "resources/notes",
    ]);
    // Excluding `area` must still allow `areas/notes` because `areas` is a different folder.
    const beside = { canContain: true, outside: "area" };
    expect(paths((await findItemsByName(nest.path, "notes", beside)).items)).toContain(
      "areas/notes",
    );
  });

  test("canContain skips single-file pages and stops after one match beyond the limit", async () => {
    const folder = join(nest.path, "inbox", "reads");
    await mkdir(folder);
    try {
      for (const n of [1, 2, 3, 4, 5]) {
        await mkdir(join(folder, `trove-${n}`));
        await writeFile(join(folder, `trove-${n}.md`), `# Trove ${n}\n`);
      }
      const catalog = await readNestCatalog(nest.path, undefined, { fresh: true });
      const read = new Set<string>();
      const fs: NameSearchOptions["fs"] = {
        ...nodeFileSystem,
        stat: (path) => (read.add(path), nodeFileSystem.stat(path)),
        readText: (path) => (read.add(path), nodeFileSystem.readText(path)),
        readdir: (path) => (read.add(path), nodeFileSystem.readdir(path)),
      };
      const options = { catalog, fs, limit: 2 };
      const holders = await findItemsByName(nest.path, "trove", { ...options, canContain: true });
      expect(paths(holders.items)).toEqual(["inbox/reads/trove-1", "inbox/reads/trove-2"]);
      expect(holders.truncated).toBe(true);
      const touched = [...read].map((path) => relative(folder, path));
      expect(touched.filter((path) => /^trove-\d\.md$/.test(path))).toEqual([]);
      expect(touched.some((path) => path.startsWith("trove-3"))).toBe(true);
      expect(touched.filter((path) => /^trove-[45]/.test(path))).toEqual([]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  test("an empty query finds nothing", async () => {
    expect(await findItemsByName(nest.path, "  ")).toEqual({ items: [], truncated: false });
  });

  test("refuses a limit that isn't a positive whole number", async () => {
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      await expect(findItemsByName(nest.path, "notes", { limit })).rejects.toThrow(RangeError);
    }
  });

  test("finds only Nido Pages and the folders with one below when asked", async () => {
    const catalog = await readNestCatalog(nest.path, undefined, { fresh: true });
    const options = { catalog, pagesOnly: await pageFolders(nest.path, catalog) };
    // Not `inbox/notes.log`, `resources/samples/notes.txt`, nor the plain `projects/…/notes` folder.
    expect(paths((await findItemsByName(nest.path, "notes", options)).items)).toEqual([
      "areas/notes",
      "resources/notes",
    ]);
    // A Markdown file isn't a Nido Page; a folder with Pages below is kept.
    expect(paths((await findItemsByName(nest.path, "kanban", options)).items)).toEqual([]);
    expect(paths((await findItemsByName(nest.path, "projects", options)).items)).toEqual([
      "projects",
    ]);
    expect(paths((await findItemsByName(nest.path, "inbox", options)).items)).toEqual([]);
    // The hidden-file rules still apply.
    expect(paths((await findItemsByName(nest.path, "old-project", options)).items)).toEqual([]);
  });

  test("finds a Nido Page by its title as well as its name, when finding Pages", async () => {
    const lisbon = join(nest.path, "areas", "lisbon");
    await mkdir(lisbon);
    await writeFile(join(lisbon, "page.md"), "---\ntitle: Trip Plan\n---\n\nDays out.\n");
    try {
      const catalog = await readNestCatalog(nest.path, undefined, { fresh: true });
      const options = { catalog, pagesOnly: await pageFolders(nest.path, catalog) };
      const found = async (query: string) =>
        paths((await findItemsByName(nest.path, query, options)).items);
      // The title written in its head, and the one made from a name, as the Pages list shows them.
      expect(await found("trip plan")).toEqual(["areas/lisbon"]);
      expect(await found("TRIP")).toEqual(["areas/lisbon"]);
      expect(await found("lisbon")).toEqual(["areas/lisbon"]);
      // A whole title ranks as an exact name does, before one that only starts with it.
      expect(await found("Syntax Tour")).toEqual([
        "resources/syntax-tour",
        "resources/syntax-tour-copy",
      ]);
      // Other searches still go by name alone.
      expect(paths((await findItemsByName(nest.path, "trip plan", { catalog })).items)).toEqual([]);
    } finally {
      await rm(lisbon, { recursive: true, force: true });
    }
  });

  test("finds the same items from the catalog", async () => {
    const walked = await findItemsByName(nest.path, "notes");
    await refreshNestCatalog(nest.path, { source: "startup" });
    // Not in the index yet, so not found until the catalog catches up.
    await writeFile(join(nest.path, "inbox", "notes-later.txt"), "Later.\n");
    expect(await findItemsByName(nest.path, "notes")).toEqual(walked);
  });

  test("gives Markdown files in a Collection's folder titles, reading the folder's page once", async () => {
    const root = join(dir, "collection-search");
    await mkdir(join(root, "tasks"), { recursive: true });
    await mkdir(join(root, ".nido"));
    await writeFile(
      join(root, "tasks", "page.md"),
      `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n  collection: {}\n---\n`,
    );
    await writeFile(join(root, "tasks", "fix-login.md"), "---\ntitle: Sign in bug\n---\nText\n");
    await writeFile(join(root, "tasks", "fix-logout.md"), "Text\n");
    await refreshNestCatalog(root, { source: "startup" });
    let collectionReads = 0;
    const fs = {
      ...nodeFileSystem,
      describe: (path: string) => {
        if (path === join(root, "tasks", "page.md")) collectionReads++;
        return nodeFileSystem.describe(path);
      },
    };
    const { items } = await findItemsByName(root, "fix-log", { fs });
    expect(items.map((item) => [item.path, item.title])).toEqual([
      ["tasks/fix-login.md", "Sign in bug"],
      ["tasks/fix-logout.md", "Fix Logout"],
    ]);
    expect(collectionReads).toBe(1);
  });

  test("reads a page folder named like a file in a Collection by its page.md", async () => {
    const root = join(dir, "collection-folder-named-md");
    await mkdir(join(root, "tasks", "named.md"), { recursive: true });
    await mkdir(join(root, ".nido"));
    await writeFile(
      join(root, "tasks", "page.md"),
      `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n  collection: {}\n---\n`,
    );
    await writeFile(
      join(root, "tasks", "named.md", "page.md"),
      `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\ntitle: Named folder\n---\n`,
    );
    await writeFile(join(root, "tasks", "named-file.md"), "Text\n");
    await refreshNestCatalog(root, { source: "startup" });
    const catalog = await readNestCatalog(root);
    const options = { catalog, pagesOnly: await pageFolders(root, catalog) };
    const { items } = await findItemsByName(root, "named", options);
    expect(items.map((item) => [item.path, item.title])).toEqual([
      ["tasks/named.md", "Named folder"],
      ["tasks/named-file.md", "Named File"],
    ]);
    // Only its title has this word.
    const byTitle = await findItemsByName(root, "folder", options);
    expect(byTitle.items.map((item) => item.path)).toEqual(["tasks/named.md"]);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGitRepository } from "../testing/git-repository.js";
import { UNREADABLE_MODES, withUnreadable } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { buildIdMap } from "./id-map.js";
import { ensureItemId } from "./item-identity.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { listItems } from "./listing.js";
import { findItemsByName } from "./name-search.js";
import { pageFolders } from "./page-folders.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { listPagesByFolder } from "./pages.js";
import { readNestCatalog } from "./catalog-items.js";
import { treeContentWithSummary } from "./traversal.js";

let nest = "";
let locked = "";

const modeName = (mode: number) => mode.toString(8).padStart(3, "0");

async function write(path: string, text: string): Promise<void> {
  await mkdir(join(nest, path, ".."), { recursive: true });
  await writeFile(join(nest, path), text);
}

async function writePage(path: string): Promise<string> {
  const id = createId();
  await write(path, createNidoPageDocument(id, "# Plan\n"));
  return id;
}

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-unreadable-"));
  locked = join(nest, "locked");
  await mkdir(join(nest, ".nido"));
  await writePage("locked/plan one.md");
  await write("locked/photos/beach.txt", "Beach\n");
  await writePage("open/plan two.md");
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const paths = (items: { path: string }[]) => items.map((item) => item.path);

describe("lists around a folder that can't be read", () => {
  for (const mode of UNREADABLE_MODES) {
    test(`list, walk and search beside a folder with mode ${modeName(mode)}`, async () => {
      await refreshNestCatalog(nest);
      const fs = withUnreadable({ folder: locked, mode });

      expect(paths((await listItems(nest, ".", { fs })).items)).toEqual(["locked", "open"]);
      const { tree } = await treeContentWithSummary(nest, ".", { fs });
      expect(tree.children.map((child) => [child.entry.path, child.children.length])).toEqual([
        ["locked", 0],
        ["open", 1],
      ]);
      expect(paths((await findItemsByName(nest, "locked", { fs })).items)).toEqual(["locked"]);
      const found = paths((await findItemsByName(nest, "plan", { fs })).items);
      expect(found).toContain("open/plan two.md");
      const pages = (await listPagesByFolder(nest, { fs })).flatMap((group) => paths(group.pages));
      expect(pages).toContain("open/plan two.md");
      // Only 311 still lets a file be opened by its name.
      expect(found.includes("locked/plan one.md")).toBe(mode === 0o311);
      expect(pages.includes("locked/plan one.md")).toBe(mode === 0o311);

      await expect(listItems(nest, "locked", { fs })).rejects.toThrow("permission denied");
      await expect(treeContentWithSummary(nest, "locked", { fs })).rejects.toThrow(
        "permission denied",
      );
    });
  }

  test("only a refused permission is passed over: a drive that fails still fails", async () => {
    await refreshNestCatalog(nest);
    const fs = withUnreadable({ folder: locked }, "EIO");
    await expect(listItems(nest, ".", { fs })).rejects.toThrow("EIO");
    await expect(treeContentWithSummary(nest, ".", { fs })).rejects.toThrow("EIO");
    await expect(findItemsByName(nest, "plan", { fs })).rejects.toThrow("EIO");
  });

  test("a page folder that can't be read is a folder in lists, and not in the Pages list", async () => {
    await writePage("locked/page.md");
    await refreshNestCatalog(nest);
    const fs = withUnreadable({ folder: locked });
    expect(
      (await listItems(nest, ".", { fs })).items.map((item) => [item.path, item.kind]),
    ).toEqual([
      ["locked", "container"],
      ["open", "container"],
    ]);
    const pages = (await listPagesByFolder(nest, { fs })).flatMap((group) => paths(group.pages));
    expect(pages).toEqual(["open/plan two.md"]);
    const catalog = await readNestCatalog(nest, fs);
    const pagesOnly = await pageFolders(nest, catalog, { fs });
    expect(
      paths((await findItemsByName(nest, "locked", { fs, catalog, pagesOnly })).items),
    ).toEqual(["locked"]);
  });

  test("never gives a page folder that can't be read a second ID", async () => {
    const id = await writePage("locked/page.md");
    const fs = withUnreadable({ folder: locked });
    await expect(ensureItemId(nest, "locked", { fs })).rejects.toThrow("permission denied");
    expect(await loadIdentityRecords(nest)).toEqual([]);
    expect((await ensureItemId(nest, "locked")).id).toBe(id);
  });

  test("finds items by ID, and searches past a repository inside", async () => {
    await writeGitRepository(join(locked, "repo"));
    await write("locked/repo/plan three.md", "# Three\n");
    const id = await writePage("open/plan four.md");
    await refreshNestCatalog(nest);
    const fs = withUnreadable({ folder: locked });
    expect((await buildIdMap(nest, { fs })).get(id)).toBe("open/plan four.md");
    expect(paths((await findItemsByName(nest, "plan", { fs })).items)).toEqual([
      "open/plan four.md",
      "open/plan two.md",
    ]);
  });
});

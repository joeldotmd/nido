import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGitRepository } from "../testing/git-repository.js";
import { canLockFolders, UNREADABLE_MODES, withUnreadable } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { findBrokenLinks } from "./broken-links.js";
import { refreshNestCatalog } from "./catalog.js";
import { readContentHistory } from "./catalog-state.js";
import type { CatalogRefreshResult } from "./catalog-types.js";
import { buildIdMap } from "./id-map.js";
import { ensureItemId } from "./item-identity.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { listItems } from "./listing.js";
import { resolveLink, type LinkReference } from "./link-resolution.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { findItemsByName } from "./name-search.js";
import { readPageDocument } from "./page-document.js";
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
  await chmod(locked, 0o755).catch(() => undefined);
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

describe("the catalog with a folder that can't be read", () => {
  /** What the refresh keeps for each item: its place, kind, ID, and whether it's there. */
  const kept = ({ index }: CatalogRefreshResult) =>
    index.entries.map(({ path, kind, status, id }) => ({ path, kind, status, id }));
  const told = ({ events }: CatalogRefreshResult) =>
    events.map(({ type, fromPath, path }) =>
      fromPath ? `${type} ${fromPath} > ${path}` : `${type} ${path}`,
    );
  const records = async () =>
    (await loadIdentityRecords(nest)).sort((a, b) => a.id.localeCompare(b.id));
  const entryAt = (result: CatalogRefreshResult, path: string) =>
    result.index.entries.find((entry) => entry.path === path);

  for (const mode of UNREADABLE_MODES) {
    test(`keeps what's inside a folder with mode ${modeName(mode)}, and says nothing`, async () => {
      await writePage("locked/page.md");
      await ensureItemId(nest, "locked/photos");
      await ensureItemId(nest, "locked/photos/beach.txt");
      const before = await refreshNestCatalog(nest);
      const recordsBefore = await records();
      expect(recordsBefore).toHaveLength(2);
      const fs = withUnreadable({ folder: locked, mode });

      // Twice, since the second compares with an index the first one wrote.
      for (let round = 0; round < 2; round++) {
        const during = await refreshNestCatalog(nest, { fs });
        expect(during.events).toEqual([]);
        expect(during.findings).toEqual([]);
        expect(during.repair).toBeUndefined();
        expect(during.index.entries).toEqual(before.index.entries);
        expect(await records()).toEqual(recordsBefore);
      }

      const after = await refreshNestCatalog(nest);
      expect(after.events).toEqual([]);
      expect(after.index.entries).toEqual(before.index.entries);
      expect(await readContentHistory(nest)).toEqual([]);
    });
  }

  test("keeps IDs that only a record holds, also ones given since the last refresh", async () => {
    await writeGitRepository(locked);
    await writePage("locked/page.md");
    await refreshNestCatalog(nest);
    // A repository's files aren't written to, so these IDs go in records.
    const folderId = (await ensureItemId(nest, "locked")).id;
    const fileId = (await ensureItemId(nest, "locked/photos/beach.txt")).id;
    await write("locked/new.txt", "New\n");
    const newId = (await ensureItemId(nest, "locked/new.txt")).id;
    const recordsBefore = await records();
    const fs = withUnreadable({ folder: locked });

    for (let round = 0; round < 2; round++) {
      const during = await refreshNestCatalog(nest, { fs });
      expect(during.events).toEqual([]);
      expect(during.findings).toEqual([]);
      expect(entryAt(during, "locked")).toMatchObject({ kind: "page", id: folderId });
      expect(await records()).toEqual(recordsBefore);
    }

    const after = await refreshNestCatalog(nest);
    expect(told(after)).toEqual(["created locked/new.txt"]);
    expect(entryAt(after, "locked")?.id).toBe(folderId);
    expect(entryAt(after, "locked/photos/beach.txt")?.id).toBe(fileId);
    expect(entryAt(after, "locked/new.txt")?.id).toBe(newId);
  });

  test("an item moved out before the lock has moved, and one deleted elsewhere is deleted", async () => {
    const { id } = await ensureItemId(nest, "locked/photos/beach.txt");
    await write("gone.txt", "Gone\n");
    await refreshNestCatalog(nest);
    await rename(join(locked, "photos/beach.txt"), join(nest, "beach.txt"));
    await rename(join(locked, "plan one.md"), join(nest, "open/plan one.md"));
    await rm(join(nest, "gone.txt"));

    const result = await refreshNestCatalog(nest, { fs: withUnreadable({ folder: locked }) });
    expect(told(result).sort()).toEqual([
      "deleted gone.txt",
      "moved locked/photos/beach.txt > beach.txt",
      "moved locked/plan one.md > open/plan one.md",
    ]);
    expect(await records()).toMatchObject([{ id, path: "beach.txt", status: "active" }]);
    expect(told(await refreshNestCatalog(nest))).toEqual([]);
  });

  test("a copy that was already there isn't taken for the page it copies", async () => {
    const text = createNidoPageDocument(createId(), "# Copied\n");
    await write("locked/copied.md", text);
    await write("z-copy.md", text);
    const before = await refreshNestCatalog(nest);
    const during = await refreshNestCatalog(nest, { fs: withUnreadable({ folder: locked }) });
    expect(during.events).toEqual([]);
    expect(during.index.entries).toEqual(before.index.entries);
  });

  test("a copy that was already there and then moved isn't taken for it either", async () => {
    const text = createNidoPageDocument(createId(), "# Copied\n");
    await write("locked/copied.md", text);
    await write("m/copied.md", text);
    await mkdir(join(nest, "n"));
    await refreshNestCatalog(nest);
    await rename(join(nest, "m/copied.md"), join(nest, "n/copied.md"));

    const during = await refreshNestCatalog(nest, { fs: withUnreadable({ folder: locked }) });
    expect(told(during)).toEqual(["moved m/copied.md > n/copied.md"]);
    expect(entryAt(during, "locked/copied.md")?.status).toBe("present");
    const after = await refreshNestCatalog(nest);
    expect(told(after)).toEqual([]);
    expect(kept(after)).toEqual(kept(during));
  });

  test("a moved folder keeps its IDs when another folder takes its place", async () => {
    await write("project/notes.txt", "Notes\n");
    const folder = await ensureItemId(nest, "project");
    const file = await ensureItemId(nest, "project/notes.txt");
    await refreshNestCatalog(nest);
    await rename(join(nest, "project"), join(nest, "project-old"));
    await write("project/notes.txt", "Other notes\n");
    const fs = withUnreadable({ folder: join(nest, "project-old") });

    const during = await refreshNestCatalog(nest, { fs });
    expect(told(during).sort()).toEqual([
      "created project",
      "created project/notes.txt",
      "moved project > project-old",
      "moved project/notes.txt > project-old/notes.txt",
    ]);
    for (const options of [{ fs }, {}, {}]) {
      const later = await refreshNestCatalog(nest, options);
      expect(told(later)).toEqual([]);
      expect(kept(later)).toEqual(kept(during));
      expect(entryAt(later, "project-old")?.id).toBe(folder.id);
      expect(entryAt(later, "project-old/notes.txt")?.id).toBe(file.id);
      expect(entryAt(later, "project")?.id).toBeUndefined();
      expect(entryAt(later, "project/notes.txt")?.id).toBeUndefined();
      expect((await records()).map(({ path, status }) => [path, status]).sort()).toEqual([
        ["project-old", "active"],
        ["project-old/notes.txt", "active"],
      ]);
    }
  });

  test("a moved folder keeps IDs given at its new path, and so does what replaced it", async () => {
    await write("project/notes.txt", "Notes\n");
    await refreshNestCatalog(nest);
    await rename(join(nest, "project"), join(nest, "project-old"));
    await write("project/notes.txt", "Other notes\n");
    const given = new Map<string, string>();
    for (const path of ["project-old", "project-old/notes.txt", "project", "project/notes.txt"]) {
      given.set(path, (await ensureItemId(nest, path)).id);
    }
    const fs = withUnreadable({ folder: join(nest, "project-old") });

    for (const options of [{ fs }, { fs }, {}, {}]) {
      const result = await refreshNestCatalog(nest, options);
      expect(told(result).filter((line) => line.startsWith("deleted"))).toEqual([]);
      for (const [path, id] of given) expect(entryAt(result, path)?.id).toBe(id);
      expect((await records()).map(({ status }) => status)).toEqual(Array(4).fill("active"));
    }
  });

  test("an item moved back out of a moved folder keeps its ID", async () => {
    await write("project/notes.txt", "Notes\n");
    const { id } = await ensureItemId(nest, "project/notes.txt");
    await refreshNestCatalog(nest);
    await rename(join(nest, "project"), join(nest, "project-old"));
    await mkdir(join(nest, "project"));
    await rename(join(nest, "project-old/notes.txt"), join(nest, "project/notes.txt"));

    const fs = withUnreadable({ folder: join(nest, "project-old") });
    for (const options of [{ fs }, {}]) {
      const result = await refreshNestCatalog(nest, options);
      expect(told(result).filter((line) => line.includes("notes.txt"))).toEqual([]);
      expect(entryAt(result, "project/notes.txt")?.id).toBe(id);
      expect(entryAt(result, "project-old/notes.txt")).toBeUndefined();
    }
  });

  test("follows a folder that moved while it can't be read, with everything inside", async () => {
    const pageId = await writePage("stuff/locked/page.md");
    await write("stuff/locked/list.txt", "List\n");
    const { id } = await ensureItemId(nest, "stuff/locked/list.txt");
    await refreshNestCatalog(nest);
    await rename(join(nest, "stuff"), join(nest, "things"));
    const fs = withUnreadable({ folder: join(nest, "things/locked") });

    const moved = await refreshNestCatalog(nest, { fs });
    expect(told(moved).sort()).toEqual([
      "moved stuff > things",
      "moved stuff/locked > things/locked",
      "moved stuff/locked/list.txt > things/locked/list.txt",
    ]);
    expect(entryAt(moved, "things/locked")).toMatchObject({ kind: "page", id: pageId });
    expect(await records()).toMatchObject([
      { id, path: "things/locked/list.txt", status: "active" },
    ]);
    expect(told(await refreshNestCatalog(nest, { fs }))).toEqual([]);
    const after = await refreshNestCatalog(nest);
    expect(told(after)).toEqual([]);
    expect(kept(after)).toEqual(kept(moved));
  });

  test("an item that was missing stays missing", async () => {
    await write("locked/old.txt", "Old\n");
    await refreshNestCatalog(nest);
    await rm(join(locked, "old.txt"));
    await refreshNestCatalog(nest);
    const during = await refreshNestCatalog(nest, { fs: withUnreadable({ folder: locked }) });
    expect(during.events).toEqual([]);
    expect(entryAt(during, "locked/old.txt")?.status).toBe("missing");
  });

  test("without an index, what's inside shows as new once it can be read", async () => {
    const { id } = await ensureItemId(nest, "locked/photos/beach.txt");
    const fs = withUnreadable({ folder: locked });
    expect(paths((await refreshNestCatalog(nest, { fs })).index.entries)).not.toContain(
      "locked/photos",
    );
    expect(told(await refreshNestCatalog(nest, { fs }))).toEqual([]);
    const after = await refreshNestCatalog(nest);
    expect(told(after).sort()).toEqual([
      "created locked/photos",
      "created locked/photos/beach.txt",
      "created locked/plan one.md",
    ]);
    expect(entryAt(after, "locked/photos/beach.txt")?.id).toBe(id);
  });

  test("still fails, writing nothing, when the drive or the Nest itself can't be read", async () => {
    const before = await refreshNestCatalog(nest);
    for (const fs of [
      withUnreadable({ folder: locked }, "EIO"),
      withUnreadable({ folder: nest, mode: 0o311 }),
    ]) {
      await expect(refreshNestCatalog(nest, { fs })).rejects.toThrow("permission denied");
    }
    expect((await refreshNestCatalog(nest)).index.entries).toEqual(before.index.entries);
  });

  test.skipIf(!canLockFolders)("holds with real permissions", async () => {
    await writePage("locked/page.md");
    const before = await refreshNestCatalog(nest);
    for (const mode of UNREADABLE_MODES) {
      await chmod(locked, mode);
      const during = await refreshNestCatalog(nest);
      const listed = paths((await listItems(nest, ".")).items);
      const found = paths((await findItemsByName(nest, "plan two")).items);
      await chmod(locked, 0o755);
      expect(during.events).toEqual([]);
      expect(during.index.entries).toEqual(before.index.entries);
      expect(listed).toEqual(["locked", "open"]);
      expect(found).toEqual(["open/plan two.md"]);
    }
    expect((await refreshNestCatalog(nest)).events).toEqual([]);
  });
});

describe("links into a folder that can't be read", () => {
  const markdown = (href: string): LinkReference => ({ kind: "markdown", href, title: null });
  const wiki = (target: string): LinkReference => ({ kind: "wiki", target });
  /** Where each link in `open/plan two.md` goes: a path, or why it's broken. */
  async function targets(links: LinkReference[], fs: ReturnType<typeof withUnreadable>) {
    const idMap = await buildIdMap(nest, { fs });
    const found: string[] = [];
    for (const link of links) {
      const target = await resolveLink(nest, "open/plan two.md", link, { nestId: "n", idMap, fs });
      found.push(
        target.kind === "item"
          ? target.path
          : target.kind === "broken"
            ? target.reason
            : target.kind,
      );
    }
    return found;
  }

  test("go where they're written, and a missing target elsewhere stays broken", async () => {
    await writePage("locked/page.md");
    await refreshNestCatalog(nest);
    const links = [
      markdown("../locked/plan%20one.md"),
      markdown("../locked"),
      markdown("../locked/page.md"),
      markdown("/locked/photos/"),
      wiki("locked/plan one"),
      wiki("plan one"),
      wiki("locked"),
      markdown("gone.md"),
      wiki("open/gone"),
    ];
    const expected = [
      "locked/plan one.md",
      "locked",
      "locked",
      "locked/photos",
      "locked/plan one.md",
      "locked/plan one.md",
      "locked",
      "not-found",
      "not-found",
    ];
    for (const mode of UNREADABLE_MODES) {
      expect(await targets(links, withUnreadable({ folder: locked, mode }))).toEqual(expected);
    }
    await expect(targets(links, withUnreadable({ folder: locked }, "EIO"))).rejects.toThrow("EIO");
  });

  test("keep the target's ID, so the link opens the same item", async () => {
    const id = await writePage("locked/kept.md");
    await refreshNestCatalog(nest);
    const fs = withUnreadable({ folder: locked });
    const idMap = await buildIdMap(nest, { fs });
    const options = { nestId: "n", idMap, fs };
    expect(await resolveLink(nest, "open/plan two.md", wiki("locked/kept"), options)).toMatchObject(
      { kind: "item", path: "locked/kept.md", id },
    );
  });

  test("a wiki link prefers an item that's surely there", async () => {
    // From the Nest's top it could be in the unreadable folder; from the Page's folder it's there.
    await write("open/locked/both.md", "Both\n");
    await refreshNestCatalog(nest);
    const fs = withUnreadable({ folder: locked });
    expect(await targets([wiki("locked/both")], fs)).toEqual(["open/locked/both.md"]);
  });

  test.skipIf(!canLockFolders)("the page opens, and the check doesn't list them", async () => {
    await write(
      "open/links.md",
      "[a](../locked/plan%20one.md) [[locked/plan one]] [b](../locked) [c](gone.md)\n",
    );
    await refreshNestCatalog(nest);
    for (const mode of UNREADABLE_MODES) {
      await chmod(locked, mode);
      try {
        const idMap = await buildIdMap(nest);
        const page = await readPageDocument(nest, "open/links.md", {
          parser: mdastParser,
          resolveLink: (path, link) => resolveLink(nest, path, link, { nestId: "n", idMap }),
        });
        expect(page.text).toContain("locked/plan one");
        const { links, unchecked } = await findBrokenLinks(nest);
        expect(links.map(({ link, reason }) => [link, reason])).toEqual([
          ["[c](gone.md)", "not-found"],
        ]);
        expect(unchecked).toEqual([]);
      } finally {
        await chmod(locked, 0o755);
      }
    }
  });
});

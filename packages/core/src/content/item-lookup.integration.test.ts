import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { copyFile, cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { buildSampleHome, type SampleHome, type SampleNest } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { readNestCatalog } from "./catalog-items.js";
import { buildIdMap, type IdMap } from "./id-map.js";
import { createItem } from "./create-item.js";
import { ensureItemId } from "./item-identity.js";
import { findItemById, findItemByPath, findItemsByPath } from "./item-lookup.js";
import { executeContentTransfer } from "./transfer-execution.js";
import { planContentTransfer } from "./transfer-plan.js";
import { recoverContentTransfer } from "./transfer-recovery.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { moveToTrash } from "./trash.js";

let dir = "";
let home: SampleHome;
let nest: SampleNest;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-item-lookup-"));
  home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  await refreshNestCatalog(nest.path, { source: "startup" });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The real file system, counting folder reads, which a walk makes and an index read doesn't. */
function countingReaddirs() {
  const fs = {
    ...nodeFileSystem,
    readdirs: 0,
    readdir(path: string) {
      fs.readdirs += 1;
      return nodeFileSystem.readdir(path);
    },
  };
  return fs;
}

describe("finding items by ID", () => {
  test("finds an item with its Nest and parent folders", async () => {
    const found = await findItemById(home.homePath, nest.pageIds["projects/software-project"]!);
    expect(found).toMatchObject({
      nestId: nest.id,
      summary: { path: "projects/software-project", kind: "page", role: "project" },
      ancestorPaths: ["projects"],
    });
  });

  test("follows a move the catalog has seen, and one it hasn't, by rebuilding once", async () => {
    const id = nest.pageIds["areas/notes"]!;
    const idMaps = new Map<string, IdMap>();
    await findItemById(home.homePath, id, { idMaps });

    await rename(join(nest.path, "areas/notes"), join(nest.path, "areas/journal"));
    await refreshNestCatalog(nest.path, { source: "on-demand" });
    const moved = await findItemById(home.homePath, id, { idMaps });
    expect(moved).toMatchObject({ summary: { path: "areas/journal" } });

    // The daemon is off: the catalog doesn't know the new Page, so the walk finds it.
    const newId = createId();
    await writeFile(join(nest.path, "inbox/fresh.md"), createNidoPageDocument(newId, "Fresh\n"));
    expect(await findItemById(home.homePath, newId, { idMaps })).toMatchObject({
      summary: { path: "inbox/fresh.md" },
    });
  });

  test("on a miss, uses the fresh maps it's given instead of walking", async () => {
    const fs = countingReaddirs();
    const idMaps = new Map<string, IdMap>();
    const freshIdMap = async () => idMaps.get(nest.id)!;
    idMaps.set(nest.id, await buildIdMap(nest.path, { fresh: true }));
    expect(await findItemById(home.homePath, createId(), { idMaps, freshIdMap, fs })).toMatchObject(
      { missing: true },
    );
    expect(fs.readdirs).toBe(0);
  });

  test("lookups sharing maps each ask the fresh map, even after another stored it", async () => {
    // The index still has `moved` at areas/notes and lacks `fresh`; the fresh map has both.
    const moved = nest.pageIds["areas/notes"]!;
    const fresh = createId();
    const idMaps = new Map([[nest.id, await buildIdMap(nest.path)]]);
    await rename(join(nest.path, "areas/notes"), join(nest.path, "areas/journal"));
    await writeFile(join(nest.path, "inbox/fresh.md"), createNidoPageDocument(fresh, "Fresh\n"));
    const freshMap = buildIdMap(nest.path, { fresh: true });
    const freshIdMap = () => freshMap;

    // The lookup for `moved` waits at its stale path while the other one stores the fresh map.
    let reached = () => {};
    const atGate = new Promise<void>((resolve) => (reached = resolve));
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stale = join(nest.path, "areas/notes");
    const fs = new Proxy(nodeFileSystem, {
      get: (target, key: keyof typeof nodeFileSystem) => {
        const method = target[key] as (...args: unknown[]) => unknown;
        return (...args: unknown[]) => {
          if (typeof args[0] !== "string" || !args[0].startsWith(stale)) {
            return method.apply(target, args);
          }
          reached();
          return gate.then(() => method.apply(target, args));
        };
      },
    });
    const findMoved = findItemById(home.homePath, moved, { idMaps, freshIdMap, fs });
    // Its first pass has asked the index's map before the other lookup starts.
    await atGate;
    expect(await findItemById(home.homePath, fresh, { idMaps, freshIdMap, fs })).toMatchObject({
      summary: { path: "inbox/fresh.md" },
    });
    expect(idMaps.get(nest.id)).toBe(await freshMap);
    release();
    expect(await findMoved).toMatchObject({ summary: { path: "areas/journal" } });
  });

  test("builds an ID map from a catalog it's given without walking", async () => {
    const fs = countingReaddirs();
    const catalog = await readNestCatalog(nest.path, undefined, { fresh: true });
    const given = await buildIdMap(nest.path, { catalog, fs });
    expect(fs.readdirs).toBe(0);
    expect([...given]).toEqual([...(await buildIdMap(nest.path, { fresh: true }))]);
  });

  test("doesn't trust a cached map whose path now holds another item", async () => {
    const id = nest.pageIds["areas/notes"]!;
    const idMaps = new Map<string, IdMap>();
    await findItemById(home.homePath, id, { idMaps });

    await rename(join(nest.path, "areas/notes"), join(nest.path, "areas/journal"));
    await writeFile(join(nest.path, "areas/notes"), "Not the Page\n");
    expect(await findItemById(home.homePath, id, { idMaps })).toMatchObject({
      summary: { path: "areas/journal" },
    });
  });

  test("counts a record only for the kind of item it was made for", async () => {
    await mkdir(join(nest.path, "inbox/plans"));
    await ensureItemId(nest.path, "inbox/plans");
    // The folder becomes a Page: its frontmatter ID wins over the folder record.
    const pageId = createId();
    await writeFile(
      join(nest.path, "inbox/plans/page.md"),
      createNidoPageDocument(pageId, "Plans\n"),
    );
    expect((await buildIdMap(nest.path, { fresh: true })).get(pageId)).toBe("inbox/plans");
    expect(await findItemById(home.homePath, pageId)).toMatchObject({
      summary: { path: "inbox/plans", kind: "page" },
    });
  });

  test("answers missing with the last known path and the nearest existing parent", async () => {
    const { id } = await ensureItemId(nest.path, "resources/samples/notes.txt");
    await rm(join(nest.path, "resources/samples/notes.txt"));
    await refreshNestCatalog(nest.path, { source: "on-demand" });
    expect(await findItemById(home.homePath, id)).toEqual({
      missing: true,
      nestId: nest.id,
      lastKnownPath: "resources/samples/notes.txt",
      nearestExistingParent: "resources/samples",
    });
    expect(await findItemById(home.homePath, createId())).toEqual({
      missing: true,
      nestId: null,
      lastKnownPath: null,
      nearestExistingParent: null,
    });
  });

  test("gives a copied ID to the path the catalog has for it", async () => {
    const id = nest.pageIds["areas/notes"]!;
    // Lexically first and newer: the catalog's path still wins.
    await cp(join(nest.path, "areas/notes"), join(nest.path, "areas/a-copy"), { recursive: true });
    expect((await buildIdMap(nest.path, { fresh: true })).get(id)).toBe("areas/notes");

    // The catalog has both copies of the sample's syntax tour: the earlier or first path wins.
    const tour = nest.pageIds["resources/syntax-tour"]!;
    expect((await buildIdMap(nest.path)).get(tour)).toBe("resources/syntax-tour");
  });

  test("gives no owner to a path the catalog index has but that has gone", async () => {
    const id = nest.pageIds["areas/notes"]!;
    await rename(join(nest.path, "areas/notes"), join(nest.path, "areas/journal"));
    expect((await buildIdMap(nest.path)).has(id)).toBe(false);
    expect((await buildIdMap(nest.path, { fresh: true })).get(id)).toBe("areas/journal");
  });

  test("finds items by path with or without IDs and skips missing and internal paths in batches", async () => {
    expect(await findItemByPath(nest.path, "inbox/quick-note.md")).toMatchObject({
      id: null,
      kind: "page",
    });
    expect(await findItemByPath(nest.path, ".nido/nest.json")).toMatchObject({ kind: "file" });
    const paths = ["inbox/quick-note.md", "inbox/gone.md", ".nido/nest.json"];
    const { items, notLookedUp } = await findItemsByPath(nest.path, paths);
    expect([...items]).toEqual([
      ["inbox/quick-note.md", await findItemByPath(nest.path, "inbox/quick-note.md")],
    ]);
    expect(notLookedUp).toBe(0);
  });

  test("counts lookups the time limit cuts off and adds nothing once they finish", async () => {
    const held = "inbox/quick-note.md";
    const release = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const details = async (path: string) => {
      if (path === join(nest.path, held)) {
        started.resolve();
        await release.promise;
      }
      return nodeFileSystem.stat(path);
    };
    const fs = { ...nodeFileSystem, stat: details, describe: details };
    const paths = ["areas/notes", held];
    const lookup = findItemsByPath(nest.path, paths, { maxTimeMs: 1_000, fs });
    await started.promise;
    const { items, notLookedUp } = await lookup;
    const found = [...items.keys()];
    expect(found).not.toContain(held);
    expect(found.length + notLookedUp).toBe(paths.length);

    release.resolve();
    await Bun.sleep(200);
    expect([...items.keys()]).toEqual(found);
  });

  test("gives no ID to a Page inside .git, as listings don't", async () => {
    const path = "code/app/.git/notes.md";
    await writeFile(join(nest.path, path), createNidoPageDocument(createId(), "Notes\n"));
    expect(await findItemByPath(nest.path, path)).toMatchObject({ kind: "page", id: null });
  });

  describe("with a record's file gone from its path", () => {
    /** A refresh of the catalog that counts the Nests it refreshed. */
    function countingRefresh() {
      const refreshed: string[] = [];
      const refresh = async (refreshing: { id: string; rootPath: string }) => {
        refreshed.push(refreshing.id);
        await refreshNestCatalog(refreshing.rootPath, { source: "on-demand" });
      };
      return { refreshed, refresh };
    }

    test("follows a file in a Git repository renamed on disk, refreshing the catalog once", async () => {
      // Inside a repository, the file's ID is only in Nido's records.
      const { id } = await ensureItemId(nest.path, "code/app/README.md");
      await rename(join(nest.path, "code/app/README.md"), join(nest.path, "code/app/NOTES.md"));
      expect(await findItemById(home.homePath, id)).toMatchObject({ missing: true });

      const { refreshed, refresh } = countingRefresh();
      expect(await findItemById(home.homePath, id, { refresh })).toMatchObject({
        nestId: nest.id,
        summary: { path: "code/app/NOTES.md", id },
      });
      expect(refreshed).toEqual([nest.id]);
      // The catalog has it now: no refresh is needed to find it again.
      expect(await findItemById(home.homePath, id, { refresh })).toMatchObject({
        summary: { path: "code/app/NOTES.md" },
      });
      expect(refreshed).toEqual([nest.id]);
    });

    test("answers missing, as without it, when the refresh fails", async () => {
      const { id } = await ensureItemId(nest.path, "code/app/README.md");
      await rename(join(nest.path, "code/app/README.md"), join(nest.path, "code/app/NOTES.md"));
      const refresh = () => Promise.reject(new Error("The catalog is busy."));
      expect(await findItemById(home.homePath, id, { refresh })).toEqual({
        missing: true,
        nestId: nest.id,
        lastKnownPath: "code/app/README.md",
        nearestExistingParent: "code/app",
      });
    });

    test("refreshes only while the record says its file is there", async () => {
      const { id } = await ensureItemId(nest.path, "code/app/README.md");
      await rm(join(nest.path, "code/app/README.md"));
      const { refreshed, refresh } = countingRefresh();
      expect(await findItemById(home.homePath, id, { refresh })).toMatchObject({
        missing: true,
        lastKnownPath: "code/app/README.md",
      });
      expect(refreshed).toEqual([nest.id]);
      // The refresh marked the record missing: a deleted file isn't looked for again.
      expect(await findItemById(home.homePath, id, { refresh })).toMatchObject({ missing: true });
      // Nor is an ID no record holds.
      expect(await findItemById(home.homePath, createId(), { refresh })).toMatchObject({
        missing: true,
      });
      expect(refreshed).toEqual([nest.id]);
    });

    test("doesn't refresh for a Page moved to trash before the catalog had it", async () => {
      // As New page makes it and opening gives it an ID; with no daemon, no refresh in between.
      const { path } = await createItem(nest.path, { kind: "page", folder: "inbox" });
      const { id } = await ensureItemId(nest.path, path);
      await moveToTrash(nest.path, path, { authority: "local-cli" });

      const { refreshed, refresh } = countingRefresh();
      expect(await findItemById(home.homePath, id, { refresh })).toMatchObject({ missing: true });
      expect(await findItemById(home.homePath, id, { refresh })).toMatchObject({ missing: true });
      expect(refreshed).toEqual([]);
    });
  });
});

describe("looking up a page by ID during a move", () => {
  /** Move `areas/notes` to `areas/journal` using `fs` and keep the ID map from before the move. */
  async function moveNotes(fs?: ReturnType<typeof failingAt>) {
    const id = nest.pageIds["areas/notes"]!;
    // Cache the original path before starting the move.
    const made = await buildIdMap(nest.path);
    expect(made.get(id)).toBe("areas/notes");
    const plan = await planContentTransfer(
      "move",
      nest.path,
      "areas/notes",
      nest.path,
      "areas/journal",
    );
    const result = await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-cli" },
      fs ? { fs } : {},
    );
    // Simulate a scan that saw both files and found the original first. Even the refreshed map
    // still points to the old path.
    const find = () =>
      findItemById(home.homePath, id, {
        idMaps: new Map([[nest.id, made]]),
        freshIdMap: async () => made,
      });
    // After the move, let the lookup rebuild the map from disk.
    const findAfter = () => findItemById(home.homePath, id, { idMaps: new Map([[nest.id, made]]) });
    return { id, result, find, findAfter };
  }

  /** Fail the first call to `method` for `path` and let later calls reach the file system. */
  function failingAt(method: "removeFile" | "removeDirectory" | "copyFileExclusive", path: string) {
    let failed = false;
    const fail = (at: string) => {
      if (failed || at !== path) return;
      failed = true;
      throw new Error("simulated stop");
    };
    return {
      ...nodeFileSystem,
      async removeFile(at: string) {
        if (method === "removeFile") fail(at);
        await nodeFileSystem.removeFile!(at);
      },
      async removeDirectory(at: string) {
        if (method === "removeDirectory") fail(at);
        await nodeFileSystem.removeDirectory!(at);
      },
      async copyFileExclusive(from: string, to: string) {
        if (method === "copyFileExclusive") fail(from);
        await copyFile(from, to);
      },
    };
  }

  test("finds the page at the original path while both files exist", async () => {
    // Interrupt the move before it removes the original file.
    const fs = failingAt("removeFile", join(nest.path, "areas/notes/page.md"));
    const { id, result, find } = await moveNotes(fs);
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
    expect(await find()).toMatchObject({ summary: { id, path: "areas/notes" } });
  });

  test("finds the page at the destination as soon as the original file is gone", async () => {
    // Stop after removing the original `page.md` but before removing its folder.
    const fs = failingAt("removeDirectory", join(nest.path, "areas/notes"));
    const { id, result, find } = await moveNotes(fs);
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
    expect(await find()).toMatchObject({ summary: { id, path: "areas/journal" } });
  });

  test("finds the page at its new path after the move finishes but before the catalog updates", async () => {
    const { id, result, findAfter } = await moveNotes();
    expect(result).toMatchObject({ status: "complete" });
    // The cached ID map and catalog still point to the old path.
    expect(await findAfter()).toMatchObject({ summary: { id, path: "areas/journal" } });
  });

  test("finds the page at the destination both before and after recovery", async () => {
    const fs = failingAt("removeDirectory", join(nest.path, "areas/notes"));
    const { id, result, find, findAfter } = await moveNotes(fs);
    if (result.status !== "interrupted") throw new Error("Expected the move to stop");
    expect(await find()).toMatchObject({ summary: { id, path: "areas/journal" } });
    expect(await recoverContentTransfer(nest.path, result.id)).toMatchObject({
      status: "complete",
    });
    expect(await findAfter()).toMatchObject({ summary: { id, path: "areas/journal" } });
  });

  test("finds the page at the destination if the original file is removed while it is read", async () => {
    const fs = failingAt("removeFile", join(nest.path, "areas/notes/page.md"));
    const { id, result } = await moveNotes(fs);
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
    const made = await buildIdMap(nest.path);
    // Simulate a move that removes `page.md` after lookup finds its folder.
    const old = join(nest.path, "areas/notes/page.md");
    const readGone = new Proxy(nodeFileSystem, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver);
        if (typeof value !== "function" || !String(key).startsWith("read")) return value;
        return (at: unknown, ...rest: unknown[]) => {
          if (at === old) throw Object.assign(new Error("ENOENT: gone"), { code: "ENOENT" });
          return value.call(target, at, ...rest);
        };
      },
    });
    const found = await findItemById(home.homePath, id, {
      idMaps: new Map([[nest.id, made]]),
      freshIdMap: async () => made,
      fs: readGone,
    });
    expect(found).toMatchObject({ summary: { id, path: "areas/journal" } });
  });

  test("finds the page through a newer unfinished move when an older one left from the same path", async () => {
    // Interrupt the first move after it removes `areas/notes/page.md` but before it removes the
    // folder.
    await moveNotes(failingAt("removeDirectory", join(nest.path, "areas/notes")));
    // Reuse `areas/notes` for a different page and interrupt its move to `areas/later` at the same
    // step.
    await rm(join(nest.path, "areas/notes"), { recursive: true, force: true });
    const id = createId();
    await mkdir(join(nest.path, "areas/notes"), { recursive: true });
    await writeFile(join(nest.path, "areas/notes/page.md"), createNidoPageDocument(id, "Later\n"));
    const before = await buildIdMap(nest.path, { fresh: true });
    expect(before.get(id)).toBe("areas/notes");
    const plan = await planContentTransfer(
      "move",
      nest.path,
      "areas/notes",
      nest.path,
      "areas/later",
    );
    const moved = await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-cli" },
      { fs: failingAt("removeDirectory", join(nest.path, "areas/notes")) },
    );
    expect(moved).toMatchObject({ status: "interrupted" });
    const found = await findItemById(home.homePath, id, {
      idMaps: new Map([[nest.id, before]]),
      freshIdMap: async () => before,
    });
    expect(found).toMatchObject({ summary: { id, path: "areas/later" } });
  });

  test("finds the page at the original path after rollback", async () => {
    const fs = failingAt("copyFileExclusive", join(nest.path, "areas/notes/page.md"));
    const { id, result, find } = await moveNotes(fs);
    expect(result).toMatchObject({ status: "interrupted", recovery: "rolled-back" });
    expect(await find()).toMatchObject({ summary: { id, path: "areas/notes" } });
  });

  test("keeps the original page at its path and finds the copy by its own ID", async () => {
    const id = nest.pageIds["areas/notes"]!;
    const made = await buildIdMap(nest.path);
    const plan = await planContentTransfer(
      "copy",
      nest.path,
      "areas/notes",
      nest.path,
      "areas/copy",
    );
    const copied = await executeContentTransfer(plan, {
      confirmed: true,
      planId: plan.id,
      authority: "local-cli",
    });
    expect(copied).toMatchObject({ status: "complete" });
    const idMaps = new Map([[nest.id, made]]);
    expect(await findItemById(home.homePath, id, { idMaps })).toMatchObject({
      summary: { id, path: "areas/notes" },
    });
    const copy = await findItemByPath(nest.path, "areas/copy");
    expect(copy.id).not.toBe(id);
    expect(await findItemById(home.homePath, copy.id!, { idMaps })).toMatchObject({
      summary: { id: copy.id, path: "areas/copy" },
    });
  });

  test("reports a deleted page as missing without scanning the Nest during an unrelated move", async () => {
    const id = nest.pageIds["projects/software-project"]!;
    const made = await buildIdMap(nest.path);
    // Leave a different page's move unfinished before deleting this page.
    const fs = failingAt("removeDirectory", join(nest.path, "areas/notes"));
    const { result } = await moveNotes(fs);
    expect(result).toMatchObject({ status: "interrupted" });
    await rm(join(nest.path, "projects/software-project"), { recursive: true, force: true });

    const fsCounting = countingReaddirs();
    const found = await findItemById(home.homePath, id, {
      idMaps: new Map([[nest.id, made]]),
      freshIdMap: async () => made,
      fs: fsCounting,
    });
    expect(found).toMatchObject({ missing: true });
    // The lookup may read the folder of unfinished transfers once. It shouldn't scan the Nest.
    expect(fsCounting.readdirs).toBeLessThanOrEqual(1);
  });
});

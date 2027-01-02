import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { appendFile, cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { buildSampleHome, type SampleNest } from "../testing/index.js";
import { HISTORY_RELATIVE_PATH } from "./catalog-state.js";
import { refreshNestCatalog } from "./catalog.js";
import { buildIdMap } from "./id-map.js";
import { readItemFacts, type ReadItemFactsOptions } from "./item-facts.js";
import { ensureItemId } from "./item-identity.js";
import { findItemByPath } from "./item-lookup.js";
import { createLastItemIndex } from "./last-items.js";
import { executeContentTransfer } from "./transfer-execution.js";
import { planContentTransfer } from "./transfer-plan.js";
import { restoreFromTrash } from "./trash-restore.js";
import { moveToTrash } from "./trash.js";

let dir = "";
let nest: SampleNest;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-item-facts-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  await refreshNestCatalog(nest.path, { source: "startup" });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const read = async (paths: string[], options: Partial<ReadItemFactsOptions> = {}) => {
  const idMap = await buildIdMap(nest.path);
  return Object.fromEntries(await readItemFacts(nest.path, paths, { idMap, ...options }));
};
const refresh = () => refreshNestCatalog(nest.path, { source: "daemon" });
const trash = (path: string) => moveToTrash(nest.path, path, { authority: "local-api" });
const write = async (path: string, text: string) => {
  await mkdir(dirname(join(nest.path, path)), { recursive: true });
  await writeFile(join(nest.path, path), text);
};
async function move(from: string, to: string) {
  const plan = await planContentTransfer("move", nest.path, from, nest.path, to);
  const confirmed = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
  expect(await executeContentTransfer(plan, confirmed)).toMatchObject({ status: "complete" });
}

describe("what cards and tooltips read", () => {
  test("gives each item once as opening it does, those in .nido included", async () => {
    const paths = ["areas/health", "inbox/notes.log", ".nido/nest.json"];
    expect(await read([...paths, paths[0]!])).toEqual({
      "areas/health": { summary: await findItemByPath(nest.path, "areas/health") },
      "inbox/notes.log": { summary: await findItemByPath(nest.path, "inbox/notes.log") },
      ".nido/nest.json": { summary: await findItemByPath(nest.path, ".nido/nest.json") },
    });
  });

  test("counts a Collection's Pages, and neither other files nor hidden Pages", async () => {
    await write(
      "Tasks/page.md",
      "---\nnido:\n  schema: nido.page.v1\n  collection:\n    views: [{name: All, layout: board}]\n---\n",
    );
    await write("Tasks/one.md", "One\n");
    await write("Tasks/two/page.md", "Two\n");
    await write("Tasks/.hidden.md", "Hidden\n");
    await write("Tasks/picture.png", "");
    const opened: string[] = [];
    const readByteChunks = (path: string) => {
      opened.push(path.slice(nest.path.length + 1).replaceAll("\\", "/"));
      return nodeFileSystem.readByteChunks(path);
    };
    expect(await read(["Tasks"], { fs: { ...nodeFileSystem, readByteChunks } })).toMatchObject({
      Tasks: { summary: { collectionLayout: "board" }, itemCount: 2 },
    });
    // A large Collection would hold up the answer if each of its Pages were read.
    expect(opened).toEqual(["Tasks/page.md"]);
  });

  test("follows an item that moved, more than once, unless another is at its path now", async () => {
    await move("areas/health", "areas/fitness");
    await move("areas/fitness", "resources/fitness");
    const moved = { summary: { path: "resources/fitness", kind: "page" } };
    expect(await read(["areas/health", "areas/fitness"])).toMatchObject({
      "areas/health": moved,
      "areas/fitness": moved,
    });
    // A Page inside a folder that moved.
    const notes = { summary: { path: "areas-old/notes" } };
    await move("areas", "areas-old");
    expect(await read(["areas/notes"])).toMatchObject({ "areas/notes": notes });
    await write("areas/health/page.md", "New\n");
    expect(await read(["areas/health"])).toMatchObject({
      "areas/health": { summary: { path: "areas/health" } },
    });
  });

  test("says what the trash holds for a gone item, and for one in a trashed folder", async () => {
    await ensureItemId(nest.path, "inbox/notes.log");
    const entry = await trash("inbox/notes.log");
    const folder = await trash("areas");
    expect(await read(["inbox/notes.log", "areas/health"])).toMatchObject({
      "inbox/notes.log": { missing: true, trash: { entryId: entry.id } },
      "areas/health": { missing: true, insideTrashed: { entryId: folder.id, path: "areas" } },
    });
  });

  test("never answers a path with an item that wasn't the last one there", async () => {
    await write("inbox/plan.md", "Plan\n");
    await ensureItemId(nest.path, "inbox/plan.md");
    await move("inbox/plan.md", "areas/old-plan.md");
    // Another Page takes the path, and has no ID.
    await write("inbox/plan.md", "New\n");
    await refresh();
    const entry = await trash("inbox/plan.md");
    expect(await read(["inbox/plan.md"])).toMatchObject({
      "inbox/plan.md": { missing: true, trash: { entryId: entry.id } },
    });

    // Copies have the ID of their original.
    for (const copy of ["inbox/copy", "inbox/second"]) {
      await cp(join(nest.path, "areas/health"), join(nest.path, copy), { recursive: true });
    }
    await refresh();
    expect(await read(["inbox/copy"])).toMatchObject({ "inbox/copy": { summary: { id: null } } });
    await rm(join(nest.path, "inbox/copy"), { recursive: true });
    await move("inbox/second", "inbox/third");
    expect(await read(["inbox/copy", "inbox/second"])).toEqual({
      "inbox/copy": { missing: true },
      "inbox/second": { missing: true },
    });

    // Another item is at the new path, and the history doesn't know yet.
    await move("areas/health", "areas/fitness");
    await write("areas/fitness/page.md", "Something else\n");
    expect(await read(["areas/health"])).toEqual({ "areas/health": { missing: true } });
  });

  test("finds an item in the trash by the paths it had before, also in a folder", async () => {
    await move("areas/health", "areas/fitness");
    await move("areas/fitness", "resources/fitness");
    const gone = ["areas/health", "areas/fitness", "resources/fitness"];
    const inTrash = async (facts: object) =>
      expect(await read(gone)).toMatchObject(Object.fromEntries(gone.map((path) => [path, facts])));
    const entry = await trash("resources/fitness");
    await inTrash({ missing: true, trash: { entryId: entry.id, path: "resources/fitness" } });
    await restoreFromTrash(nest.path, entry.id, { authority: "local-api" });
    await inTrash({ summary: { path: "resources/fitness" } });
    const folder = await trash("resources");
    await inTrash({ missing: true, insideTrashed: { entryId: folder.id, path: "resources" } });
  });

  test("follows a Page by the path of its page.md, or with a slash at the end", async () => {
    const asked = ["areas/health/page.md", "areas/health/", "areas/health"];
    const all = async (facts: object) =>
      expect(await read(asked)).toMatchObject(
        Object.fromEntries(asked.map((path) => [path, facts])),
      );
    await move("areas/health", "areas/fitness");
    await all({ summary: { path: "areas/fitness" } });
    const entry = await trash("areas/fitness");
    await all({ missing: true, trash: { entryId: entry.id } });
  });

  test("follows each of two items that were at the same new path", async () => {
    // As an agent replaces a Page with its draft, before Nido looks again.
    for (const path of ["inbox/plan.md", "inbox/draft.md"]) {
      await write(path, `${path}\n`);
      await ensureItemId(nest.path, path);
    }
    await refresh();
    await rename(join(nest.path, "inbox/plan.md"), join(nest.path, "inbox/old-plan.md"));
    await rename(join(nest.path, "inbox/draft.md"), join(nest.path, "inbox/plan.md"));
    await refresh();
    await move("inbox/plan.md", "areas/plan.md");
    await move("inbox/old-plan.md", "areas/old-plan.md");
    expect(await read(["inbox/draft.md", "inbox/plan.md", "inbox/old-plan.md"])).toMatchObject({
      "inbox/draft.md": { summary: { path: "areas/plan.md" } },
      "inbox/plan.md": { summary: { path: "areas/plan.md" } },
      "inbox/old-plan.md": { summary: { path: "areas/old-plan.md" } },
    });
  });

  test("follows an item restored under another name, and the one that took its path", async () => {
    for (const path of ["inbox/a.md", "inbox/b.md"]) {
      await write(path, `${path}\n`);
      await ensureItemId(nest.path, path);
    }
    await refresh();
    await move("inbox/a.md", "inbox/x.md");
    const entry = await trash("inbox/x.md");
    await move("inbox/b.md", "inbox/x.md");
    const restored = await restoreFromTrash(nest.path, entry.id, {
      authority: "local-api",
      ifTaken: "keep-both",
    });
    await move("inbox/x.md", "inbox/y.md");
    expect(await read(["inbox/a.md", "inbox/b.md"])).toMatchObject({
      "inbox/a.md": { summary: { path: restored.path } },
      "inbox/b.md": { summary: { path: "inbox/y.md" } },
    });
  });

  test("reads only what the history got since, and skips a damaged line", async () => {
    const historyPath = join(nest.path, HISTORY_RELATIVE_PATH);
    const lastItems = createLastItemIndex();
    await move("areas/health", "areas/fitness");
    const first = await lastItems.movedFrom(nest.path);
    expect(first.get("areas/health")?.path).toBe("areas/fitness");

    // Spoiled without a change to its length, what was read before no longer answers if read again.
    const text = await nodeFileSystem.readText(historyPath);
    await writeFile(historyPath, text.replaceAll("areas/health", "areas/xxxxxx"));
    await appendFile(historyPath, "{ damaged\n");
    await move("areas/fitness", "resources/fitness");
    const entry = await trash("inbox/notes.log");
    expect(await read(["areas/health", "inbox/notes.log"], { lastItems })).toMatchObject({
      "areas/health": { summary: { path: "resources/fitness" } },
      "inbox/notes.log": { missing: true, trash: { entryId: entry.id } },
    });

    // A shorter history is another one, so all of it is read.
    await writeFile(historyPath, "");
    expect((await lastItems.movedFrom(nest.path)).size).toBe(0);
  });

  test("reads the ID records as often for many moved items as for one", async () => {
    await ensureItemId(nest.path, "inbox/notes.log");
    await move("areas", "areas-old");
    const recordReads = async (paths: string[]) => {
      const reads = spyOn(nodeFileSystem, "readText");
      try {
        await readItemFacts(nest.path, paths, { idMap: new Map() });
        return reads.mock.calls.filter(([path]) => /\.nido.content.[^/\\]+\.json$/u.test(path))
          .length;
      } finally {
        reads.mockRestore();
      }
    };
    const one = await recordReads(["areas/health"]);
    expect(one).toBeGreaterThan(0);
    expect(await recordReads(["areas/health", "areas/notes"])).toBe(one);
  });

  test("answers a path outside the Nest as one with nothing there", async () => {
    await writeFile(join(dir, "secret.md"), "Secret\n");
    const paths = ["inbox/nothing.md", "../../../../secret.md", "/etc/passwd", "../nothing.md"];
    expect(await read(paths)).toEqual(
      Object.fromEntries(paths.map((path) => [path, { missing: true }])),
    );
  });

  test("gives null for an item that can't be read, and the others all the same", async () => {
    const stuck = join(nest.path, "inbox/notes.log");
    const refuse =
      <Answer>(next: (path: string) => Promise<Answer>) =>
      async (path: string) => {
        if (path === stuck) throw Object.assign(new Error("Denied"), { code: "EACCES" });
        return next(path);
      };
    const fs = {
      ...nodeFileSystem,
      stat: refuse(nodeFileSystem.stat),
      describe: refuse(nodeFileSystem.describe),
    };
    expect(await read(["inbox/notes.log", "areas/health"], { fs })).toMatchObject({
      "inbox/notes.log": null,
      "areas/health": { summary: { path: "areas/health" } },
    });
  });
});

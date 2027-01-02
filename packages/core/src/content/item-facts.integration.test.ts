import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { buildSampleHome, type SampleNest } from "../testing/index.js";
import { refreshNestCatalog } from "./catalog.js";
import { buildIdMap } from "./id-map.js";
import { readItemFacts } from "./item-facts.js";
import { ensureItemId } from "./item-identity.js";
import { findItemByPath } from "./item-lookup.js";
import { executeContentTransfer } from "./transfer-execution.js";
import { planContentTransfer } from "./transfer-plan.js";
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

const read = async (paths: string[], fs = nodeFileSystem) => {
  const facts = await readItemFacts(nest.path, paths, { idMap: await buildIdMap(nest.path), fs });
  return Object.fromEntries(facts);
};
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
    expect(await read(["Tasks"])).toMatchObject({
      Tasks: { summary: { collectionLayout: "board" }, itemCount: 2 },
    });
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
    const entry = await moveToTrash(nest.path, "inbox/notes.log", { authority: "local-api" });
    const folder = await moveToTrash(nest.path, "areas", { authority: "local-api" });
    expect(await read(["inbox/notes.log", "areas/health"])).toMatchObject({
      "inbox/notes.log": { missing: true, trash: { entryId: entry.id } },
      "areas/health": { missing: true, insideTrashed: { entryId: folder.id, path: "areas" } },
    });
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
    expect(await read(["inbox/notes.log", "areas/health"], fs)).toMatchObject({
      "inbox/notes.log": null,
      "areas/health": { summary: { path: "areas/health" } },
    });
  });
});

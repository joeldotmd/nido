// The change records and turn tickets are read as the monitor would, from the real functions that
// write them. A path missing here could put half a move in a version.
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { nestChangesPath } from "../content/nest-turn-tickets.js";
import { takeNestTurn, withNestTurn } from "../content/nest-turns.js";
import { renamePage } from "../content/page-rename.js";
import {
  executeContentTransfer,
  planContentTransfer,
  recoverContentTransfer,
} from "../content/transfer.js";
import type { TransferFileSystem } from "../content/transfer-types.js";
import { deleteItem } from "../content/trash-delete.js";
import { restoreFromTrash } from "../content/trash-restore.js";
import { moveToTrash } from "../content/trash.js";
import { undoChange } from "../content/undo/undo.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { listChangeRecords, listChangesSince, listRunningChanges } from "./running-changes.js";
import { createTestNest, removeFolder, tempFolder, writeTestFile } from "./test-helpers.js";

// Several real moves in a row can take seconds on a busy computer.
setDefaultTimeout(30_000);

const authority = "local-scripted" as const;
let root = "";
let nest = "";

beforeEach(async () => {
  root = await tempFolder("running-changes");
  nest = (await createTestNest(root, "Personal")).root;
});

afterEach(() => removeFolder(root));

/** The paths of every change that `run` made, sorted. */
async function pathsChangedBy(run: () => Promise<unknown>): Promise<string[][]> {
  const before = await listChangeRecords(nest);
  await run();
  const changes = await listChangesSince(nest, before);
  return changes.map(({ paths }) => [...(paths ?? ["unknown"])].sort()).sort();
}

async function move(
  from: string,
  to: string,
  targetNest = nest,
  fs: TransferFileSystem = nodeFileSystem,
) {
  const plan = await planContentTransfer("move", nest, from, targetNest, to);
  return executeContentTransfer(plan, { confirmed: true, planId: plan.id, authority }, { fs });
}

describe("listChangesSince", () => {
  test("gives a move's old and new place, and the files whose links it changed", async () => {
    await writeTestFile(nest, "tree/a.md", "a\n");
    await writeTestFile(nest, "links.md", "[a](tree/a.md)\n");
    await writeTestFile(nest, "other.md", "no links\n");
    expect(await pathsChangedBy(() => move("tree", "moved"))).toEqual([
      ["links.md", "moved", "tree"],
    ]);
    expect(await listChangesSince(nest, await listChangeRecords(nest))).toEqual([]);
  });

  test("gives each Nest only its own side of a move between two", async () => {
    const work = (await createTestNest(root, "Work")).root;
    await writeTestFile(nest, "a.md", "a\n");
    const before = await listChangeRecords(work);
    expect(await pathsChangedBy(() => move("a.md", "arrived.md", work))).toEqual([["a.md"]]);
    expect((await listChangesSince(work, before)).map(({ paths }) => paths)).toEqual([
      ["arrived.md"],
    ]);
  });

  test("gives the paths of trash, restores, deletes, renames and undos", async () => {
    await writeTestFile(nest, "a.md", "a\n");
    await writeTestFile(nest, "b.md", "b\n");
    let entryId = "";
    const trash = async () => {
      entryId = (await moveToTrash(nest, join(nest, "a.md"), { authority })).id;
    };
    expect(await pathsChangedBy(trash)).toEqual([["a.md"]]);
    expect(await pathsChangedBy(() => restoreFromTrash(nest, entryId, { authority }))).toEqual([
      ["a.md"],
    ]);
    expect(
      await pathsChangedBy(() =>
        deleteItem(nest, join(nest, "b.md"), { authority, confirmed: true }),
      ),
    ).toEqual([["b.md"]]);

    await writeTestFile(nest, "Draft/page.md", "---\ntitle: Draft\n---\n");
    const renamed = await pathsChangedBy(() => renamePage(nest, "Draft", "Final", { authority }));
    expect([...new Set(renamed.flat())].sort()).toEqual(["Draft", "final"]);

    const result = await move("a.md", "c.md");
    if (result.status !== "complete") throw new Error("The move didn't finish");
    const undone = await pathsChangedBy(() => undoChange(nest, result.id, { authority }));
    expect([...new Set(undone.flat())].sort()).toEqual(["a.md", "c.md"]);
  });

  test("notices a move that stopped before the save and was finished during it", async () => {
    await writeTestFile(nest, "tree/a.txt", "a\n");
    let failed = false;
    const stops = {
      ...nodeFileSystem,
      async removeFile(path: string) {
        if (!failed && path.endsWith("a.txt")) {
          failed = true;
          throw new Error("simulated stop");
        }
        await nodeFileSystem.removeFile?.(path);
      },
    };
    const stopped = await move("tree", "moved", nest, stops);
    if (stopped.status !== "interrupted") throw new Error("The move didn't stop");
    expect(await listRunningChanges(nest)).toEqual([]);
    expect(await pathsChangedBy(() => recoverContentTransfer(nest, stopped.id))).toEqual([
      ["moved", "tree"],
    ]);
  });

  test("says when a record doesn't name its paths", async () => {
    const id = createId();
    const write = () => writeTestFile(nest, `.nido/audit/deletes/${id}.json`, "{ damaged");
    expect(await pathsChangedBy(write)).toEqual([["unknown"]]);
  });
});

describe("listRunningChanges", () => {
  test("lists a turn that runs alone, not one that waits or that shares the Nest", async () => {
    const together = await takeNestTurn(nest, { kind: "together" }, { what: "save" });
    expect(await listRunningChanges(nest)).toEqual([]);
    await together.release();

    const running = { kind: "alone", paths: ["a", "b"] } as const;
    const first = await takeNestTurn(nest, running, { what: "change" });
    let isWaiting = () => {};
    const waits = new Promise<void>((resolve) => (isWaiting = resolve));
    const second = takeNestTurn(
      nest,
      { kind: "alone", paths: ["c"] },
      { what: "change", onWait: () => isWaiting() },
    );
    await waits;
    expect((await listRunningChanges(nest)).map(({ paths }) => paths)).toEqual([["a", "b"]]);
    await first.release();
    await (await second).release();
    expect(await listRunningChanges(nest)).toEqual([]);
  });

  test("ignores the ticket of a process that ended", async () => {
    const ended = Bun.spawn([process.execPath, "-e", ""]);
    await ended.exited;
    const folder = nestChangesPath(nest);
    await withNestTurn(nest, { kind: "alone" }, { what: "change" }, async () => {
      const [name = ""] = (await readdir(folder)).filter((one) => one.endsWith(".running.json"));
      const ticket: unknown = JSON.parse(await readFile(join(folder, name), "utf8"));
      const left = name.replace(/-[0-9a-f-]{36}/, `-${createId()}`);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, left), JSON.stringify({ ...Object(ticket), pid: ended.pid }));
      // This process's own turn doesn't name its paths.
      expect((await listRunningChanges(nest)).map(({ paths }) => paths)).toEqual([null]);
    });
    expect(await listRunningChanges(nest)).toEqual([]);
  });
});

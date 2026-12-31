// The change records and turn tickets are read as the monitor would, from the real functions that
// write them. A path missing here could put half a move in a version.
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { claimChange, releaseChange } from "../content/change-runner.js";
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
import type { ProcessIdentity } from "../filesystem/process-liveness.js";
import { createId } from "../utils/id.js";
import { listChangeRecords, listChangesSince, listRunningChanges } from "./running-changes.js";
import {
  createTestNest,
  registerTestNests,
  removeFolder,
  tempFolder,
  writeTestFile,
} from "./test-helpers.js";

// Several real moves in a row can take seconds on a busy computer.
setDefaultTimeout(30_000);

const authority = "local-scripted" as const;
let root = "";
let nest = "";

beforeEach(async () => {
  root = await tempFolder("running-changes");
  nest = await addNest("personal");
});

afterEach(() => removeFolder(root));

const nests: { root: string; id: string }[] = [];

async function addNest(name: string): Promise<string> {
  if (name === "personal") nests.length = 0;
  nests.push(await createTestNest(root, name));
  await registerTestNests(root, nests);
  return nests.at(-1)?.root ?? "";
}

const inHome = (nestRoot: string) => ({
  homePath: root,
  nestId: nests.find((one) => one.root === nestRoot)?.id ?? "",
});
const running = (nestRoot = nest) => listRunningChanges(nestRoot, inHome(nestRoot));
const changesSince = (nestRoot: string, before: ReadonlySet<string>) =>
  listChangesSince(nestRoot, inHome(nestRoot), before);

/** The paths of every change that `run` made, sorted. */
async function pathsChangedBy(run: () => Promise<unknown>): Promise<string[][]> {
  const before = await listChangeRecords(nest);
  await run();
  const changes = await changesSince(nest, before);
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
    expect(await changesSince(nest, await listChangeRecords(nest))).toEqual([]);
  });

  test("gives each Nest only its own side of a move between two", async () => {
    const work = await addNest("work");
    await writeTestFile(nest, "a.md", "a\n");
    const before = await listChangeRecords(work);
    expect(await pathsChangedBy(() => move("a.md", "arrived.md", work))).toEqual([["a.md"]]);
    expect((await changesSince(work, before)).map(({ paths }) => paths)).toEqual([["arrived.md"]]);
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
    expect(await running()).toEqual([]);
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
    expect(await running()).toEqual([]);
    await together.release();

    const alone = { kind: "alone", paths: ["a", "b"] } as const;
    const first = await takeNestTurn(nest, alone, { what: "change" });
    let isWaiting = () => {};
    const waits = new Promise<void>((resolve) => (isWaiting = resolve));
    const second = takeNestTurn(
      nest,
      { kind: "alone", paths: ["c"] },
      { what: "change", onWait: () => isWaiting() },
    );
    await waits;
    expect((await running()).map(({ paths }) => paths)).toEqual([["a", "b"]]);
    await first.release();
    await (await second).release();
    expect(await running()).toEqual([]);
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
      expect((await running()).map(({ paths }) => paths)).toEqual([null]);
    });
    expect(await running()).toEqual([]);
  });

  const time = "2026-11-10T09:30:00.000Z";
  const base = { principal: "local-owner", authority, sender: null, startedAt: time };
  const item = { path: "a.md", name: "a.md", kind: "file", itemId: null, size: 1, items: null };
  const names = { title: null, name: null };
  const sourceRecord = {
    ...base,
    schema: "nido.transfer-source-audit.v1",
    operation: "move",
    sourcePath: "a.md",
    target: { nestId: null, nestName: null, path: "elsewhere.md" },
    completedAt: null,
    outcome: "interrupted",
    recovered: false,
  };
  const kinds: [string, string, object, string[]][] = [
    ["a move to another Nest", "audit/transfers", sourceRecord, ["a.md"]],
    [
      "a permanent delete",
      "audit/deletes",
      {
        ...base,
        ...item,
        schema: "nido.delete-record.v1",
        outcome: "interrupted",
        endedAt: null,
      },
      ["a.md"],
    ],
    [
      "the title change of a rename",
      "audit/retitles",
      {
        ...base,
        schema: "nido.retitle-audit.v1",
        path: "Draft",
        before: names,
        after: names,
        completedAt: time,
      },
      ["Draft"],
    ],
    [
      "the trash record of a Replace",
      "audit/trash",
      {
        ...base,
        ...item,
        schema: "nido.trash-audit.v1",
        trashedAt: time,
        outcome: "in-trash",
        endedAt: null,
        restoredTo: null,
      },
      ["a.md"],
    ],
    [
      "an undo",
      "transactions/undos",
      {
        ...base,
        schema: "nido.undo-transaction.v1",
        undoes: createId(),
        actions: [
          { action: "move", from: "new.md", to: "old.md" },
          { action: "restore", entryId: createId(), path: "new.md" },
        ],
        done: [],
        pendingTransferId: null,
      },
      ["new.md", "old.md"],
    ],
  ];

  async function endedProcess(): Promise<ProcessIdentity> {
    const ended = Bun.spawn([process.execPath, "-e", ""]);
    await ended.exited;
    return { pid: ended.pid, startedAt: null };
  }

  const writeRecord = (folder: string, id: string, content: object) =>
    writeTestFile(nest, `.nido/${folder}/${id}.json`, JSON.stringify({ ...content, id }));

  test.each(kinds)(
    "lists %s only while its process works on it",
    async (_, folder, record, paths) => {
      const id = createId();
      const runner = await claimChange(id);
      try {
        await writeRecord(folder, createId(), { ...record, runner: await endedProcess() });
        await writeRecord(folder, createId(), { ...record, runner: null });
        await writeTestFile(nest, `.nido/${folder}/${createId()}.json`, "{ damaged");
        await writeRecord(folder, id, { ...record, runner });
        expect(await running()).toEqual([{ id, paths }]);
        expect(await running()).toEqual([{ id, paths }]);
      } finally {
        releaseChange(id);
      }
      expect(await running()).toEqual([]);
    },
  );

  test("opens the record of an ended change once, and of a stopped move every time", async () => {
    const stopped = createId();
    await writeRecord("audit/transfers", stopped, { ...sourceRecord, runner: null });
    for (const [, folder, record] of kinds.filter(([, folder]) => folder.startsWith("audit/"))) {
      await writeRecord(folder, createId(), { ...record, outcome: "deleted", runner: null });
    }
    const reads = spyOn(nodeFileSystem, "readRegularText");
    try {
      await running();
      expect(reads).toHaveBeenCalledTimes(5);
      reads.mockClear();
      const runner = await claimChange(stopped);
      await writeRecord("audit/transfers", stopped, { ...sourceRecord, runner });
      expect(await running()).toEqual([{ id: stopped, paths: ["a.md"] }]);
      expect(reads).toHaveBeenCalledTimes(1);
    } finally {
      reads.mockRestore();
      releaseChange(stopped);
    }
  });

  test("gives an undo's paths with the files whose links its finished moves changed", async () => {
    await writeTestFile(nest, "a.md", "new\n");
    await writeTestFile(nest, "b.md", "old\n");
    await writeTestFile(nest, "links.md", "[a](a.md)\n");
    const plan = await planContentTransfer("move", nest, "a.md", nest, "b.md", {
      ifTaken: "replace",
    });
    await executeContentTransfer(plan, { confirmed: true, planId: plan.id, authority });
    const id = createId();
    let during: string[] | undefined;
    await undoChange(nest, plan.id, {
      authority,
      id,
      aroundStep: async (action, run) => {
        if (action.action === "restore") {
          const undo = (await running()).find((change) => change.id === id);
          during = [...(undo?.paths ?? [])].sort();
        }
        return run();
      },
    });
    expect(during).toEqual(["a.md", "b.md", "links.md"]);
    expect(await running()).toEqual([]);
  });

  /** Undoes a move from Personal to Work that replaced an item there, and looks between its steps. */
  async function lookDuringUndo(look: () => Promise<void>): Promise<string> {
    const work = await addNest("work");
    await writeTestFile(nest, "a.md", "new\n");
    await writeTestFile(work, "b.md", "old\n");
    const plan = await planContentTransfer("move", nest, "a.md", work, "b.md", {
      ifTaken: "replace",
    });
    await executeContentTransfer(plan, { confirmed: true, planId: plan.id, authority });
    let steps = 0;
    await undoChange(nest, plan.id, {
      authority,
      homePath: root,
      aroundStep: async (_, run) => {
        steps += 1;
        if (steps === 2) await look();
        return run();
      },
    });
    expect(steps).toBe(2);
    return work;
  }

  test("gives each Nest only its own paths of an undo between two", async () => {
    let before = new Set<string>();
    const work = await lookDuringUndo(async () => {
      const [, there] = nests;
      expect((await running()).map(({ paths }) => paths)).toEqual([["a.md"]]);
      expect((await running(there?.root)).map(({ paths }) => paths)).toEqual([["b.md"]]);
      before = await listChangeRecords(nest);
    });
    // The undo's own record is the same in both Nests.
    expect((await changesSince(nest, before)).map(({ paths }) => paths)).toEqual([["a.md"]]);
    expect(await running(work)).toEqual([]);
  });

  test("goes on without a Nest that's missing, damaged or doesn't answer", async () => {
    const gone = await addNest("gone");
    const damaged = await addNest("damaged");
    const silent = await addNest("silent");
    await rm(gone, { recursive: true });
    await rm(join(damaged, ".nido"), { recursive: true });
    await writeFile(join(damaged, ".nido"), "not a folder");
    await writeTestFile(silent, `.nido/transactions/undos/${createId()}.json`, "{}");
    const { readRegularText: read } = nodeFileSystem;
    let asked = 0;
    let answer = () => {};
    const reads = spyOn(nodeFileSystem, "readRegularText").mockImplementation(async (path) => {
      if (!path.startsWith(silent)) return read(path);
      asked += 1;
      await new Promise<void>((resolve) => (answer = resolve));
      return "{}";
    });
    try {
      const start = performance.now();
      await lookDuringUndo(async () => {
        const work = nests.at(-1)?.root;
        for (let check = 0; check < 5; check += 1) expect(await running(work)).toHaveLength(1);
      });
      // It waits once for a drive that hangs, not at every check.
      expect(asked).toBe(1);
      expect(performance.now() - start).toBeLessThan(20_000);
      answer();
      await Bun.sleep(10);
      const again = running();
      await Bun.sleep(100);
      expect(asked).toBe(2);
      answer();
      expect(await again).toEqual([]);
    } finally {
      reads.mockRestore();
    }
  });
});

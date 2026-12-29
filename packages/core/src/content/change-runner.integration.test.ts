import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isProcessRunning } from "../filesystem/process-liveness.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { isChangeRunning } from "./change-runner.js";
import { createItem } from "./create-item.js";
import { renamePage } from "./page-rename.js";
import { executeContentTransfer, planContentTransfer } from "./transfer.js";
import { deleteItem } from "./trash-delete.js";
import { moveToTrash } from "./trash.js";
import { restoreFromTrash } from "./trash-restore.js";
import { DeleteRecordSchema } from "./trash-types.js";
import { recoverUndo, undoChange } from "./undo/undo.js";
import { UndoJournalSchema } from "./undo/undo-types.js";

// A monitor in another process has only the files to go by, so these tests look at the files too.

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-change-runner-"));
  await mkdir(join(nest, ".nido"));
  await mkdir(join(nest, "inbox"));
  await mkdir(join(nest, "archive"));
  await writeFile(join(nest, "inbox/plan.md"), "# Plan\n");
  await writeFile(join(nest, "archive/plan.md"), "# Old plan\n");
  await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const byCli = { authority: "local-cli" as const };

type Seen = { folder: string; id: string; retitleId?: string | null };

/** The records that name a living process, as another process would see them. */
async function running(): Promise<Seen[]> {
  const seen: Seen[] = [];
  for (const folder of [
    "audit/deletes",
    "audit/retitles",
    "audit/trash",
    "audit/transfers",
    "transactions/transfers",
    "transactions/undos",
  ]) {
    const path = join(nest, ".nido", ...folder.split("/"));
    for (const name of await readdir(path).catch(() => [])) {
      if (!name.endsWith(".json")) continue;
      const record = JSON.parse(await readFile(join(path, name), "utf8"));
      if (!record.runner || !(await isProcessRunning(record.runner))) continue;
      seen.push({ folder, id: record.id, retitleId: record.retitleId });
    }
  }
  return seen;
}
const folders = (seen: Seen[] | undefined) => seen?.map(({ folder }) => folder);

/**
 * Looks twice during a move: when it's about to save its transaction, so before anything marks the
 * move itself as running, and when it removes the original.
 */
function lookDuringMove() {
  const looks: { before?: Seen[]; during?: Seen[] } = {};
  const { writeTextExclusive, removeFile } = nodeFileSystem;
  const transactions = join(".nido", "transactions", "transfers") + sep;
  const spies = [
    spyOn(nodeFileSystem, "writeTextExclusive").mockImplementation(async (path, ...rest) => {
      if (path.includes(transactions)) looks.before ??= await running();
      await writeTextExclusive(path, ...rest);
    }),
    spyOn(nodeFileSystem, "removeFile").mockImplementation(async (path) => {
      if (!String(path).includes(`${sep}.nido${sep}`)) looks.during ??= await running();
      await removeFile(path);
    }),
  ];
  return { looks, restore: () => spies.forEach((spy) => spy.mockRestore()) };
}

describe("a change with more than one step", () => {
  test("a rename counts as running from its title change until the folder moved", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const { looks, restore } = lookDuringMove();
    try {
      await renamePage(nest, path, "Trip plan", byCli);
    } finally {
      restore();
    }
    expect(folders(looks.before)).toEqual(["audit/retitles"]);
    // The move names the title change, so the two are one change.
    expect(folders(looks.during)).toEqual(["audit/retitles", "transactions/transfers"]);
    expect(looks.during?.[1]?.retitleId).toBe(looks.before?.[0]?.id);
    expect(await running()).toEqual([]);
  });

  test("a rename that fails doesn't count as running, nor does the title it put back", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const copy = spyOn(nodeFileSystem, "copyFileExclusive").mockImplementation(async () => {
      throw new Error("simulated stop");
    });
    try {
      await expect(renamePage(nest, path, "Trip plan", byCli)).rejects.toThrow("simulated stop");
    } finally {
      copy.mockRestore();
    }
    expect(await readdir(join(nest, ".nido/audit/retitles"))).toHaveLength(2);
    expect(await running()).toEqual([]);
  });

  test("a move's Replace counts as running from the trash until the move is done", async () => {
    const plan = await planContentTransfer("move", nest, "inbox/plan.md", nest, "archive/plan.md", {
      ifTaken: "replace",
    });
    const { looks, restore } = lookDuringMove();
    try {
      await executeContentTransfer(plan, { confirmed: true, planId: plan.id, ...byCli });
    } finally {
      restore();
    }
    expect(folders(looks.before)).toEqual(["audit/trash"]);
    expect(folders(looks.during)).toEqual(["audit/trash", "transactions/transfers"]);
    expect(await running()).toEqual([]);
  });

  test("a restore's Replace counts as running until the item is back", async () => {
    const entry = await moveToTrash(nest, "inbox/plan.md", byCli);
    expect(await running()).toEqual([]);
    await writeFile(join(nest, "inbox/plan.md"), "# Another plan\n");
    let during: Seen[] | undefined;
    const fs = {
      ...nodeFileSystem,
      async rename(from: string, to: string) {
        if (from.includes(`${sep}${entry.id}${sep}item${sep}`)) during = await running();
        await nodeFileSystem.rename(from, to);
      },
    };
    await restoreFromTrash(nest, entry.id, { ...byCli, ifTaken: "replace", fs });
    expect(folders(during)).toEqual(["audit/trash"]);
    expect(await running()).toEqual([]);
  });
});

describe("a permanent delete", () => {
  const ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70";
  const yes = { ...byCli, confirmed: true, idFactory: () => ID };
  const record = async () =>
    DeleteRecordSchema.parse(
      JSON.parse(await readFile(join(nest, ".nido/audit/deletes", `${ID}.json`), "utf8")),
    );

  test("counts as running until the item is gone", async () => {
    let during = false;
    const fs = {
      ...nodeFileSystem,
      async remove(path: string) {
        if (path === join(nest, "inbox")) during = await isChangeRunning(await record());
        await nodeFileSystem.remove(path);
      },
    };
    await deleteItem(nest, "inbox", { ...yes, fs });
    expect(during).toBe(true);
    expect(await record()).toMatchObject({ outcome: "deleted", runner: null });
  });

  test("that failed doesn't count as running, though its process goes on", async () => {
    const fs = {
      ...nodeFileSystem,
      async remove() {
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      },
    };
    await expect(deleteItem(nest, "inbox", { ...yes, fs })).rejects.toThrow();
    expect(await record()).toMatchObject({ outcome: "interrupted", runner: null });
  });

  test("whose process was killed doesn't count as running", async () => {
    const script = `
      const { deleteItem } = await import(${JSON.stringify(import.meta.resolve("./trash-delete.js"))});
      const { nodeFileSystem } = await import(${JSON.stringify(import.meta.resolve("../filesystem/filesystem.js"))});
      const [nest, id] = process.argv.slice(1);
      const fs = {
        ...nodeFileSystem,
        remove() {
          process.kill(process.pid, "SIGKILL");
          return new Promise(() => {});
        },
      };
      await deleteItem(nest, "inbox", {
        authority: "local-cli", confirmed: true, idFactory: () => id, fs,
      });
    `;
    const child = Bun.spawn([process.execPath, "-e", script, nest, ID], { stderr: "inherit" });
    expect(await child.exited).not.toBe(0);
    const left = await record();
    expect(left).toMatchObject({ outcome: "interrupted", runner: { pid: child.pid } });
    expect(await isChangeRunning(left)).toBe(false);
  });

  test("recorded before Nido named the process counts as stopped", async () => {
    await deleteItem(nest, "inbox", yes);
    const { runner: _runner, ...old } = await record();
    expect(await isChangeRunning(DeleteRecordSchema.parse(old))).toBe(false);
  });
});

describe("an undo", () => {
  const journal = async (id: string) =>
    UndoJournalSchema.parse(
      JSON.parse(await readFile(join(nest, ".nido/transactions/undos", `${id}.json`), "utf8")),
    );

  test("counts as running while its steps run, and can't be recovered meanwhile", async () => {
    const entry = await moveToTrash(nest, "inbox/plan.md", byCli);
    const id = createId();
    let during = false;
    await undoChange(nest, entry.id, {
      ...byCli,
      id,
      aroundStep: async (_action, run) => {
        during = await isChangeRunning(await journal(id));
        await expect(recoverUndo(nest, id, byCli)).rejects.toThrow(
          `Unable to recover "${id}": it's still running.`,
        );
        return run();
      },
    });
    expect(during).toBe(true);
    expect(existsSync(join(nest, "inbox/plan.md"))).toBe(true);
    expect(await running()).toEqual([]);
  });

  test("that failed partway doesn't count as running, and can be recovered", async () => {
    const plan = await planContentTransfer("move", nest, "inbox/plan.md", nest, "archive/plan.md", {
      ifTaken: "replace",
    });
    await executeContentTransfer(plan, { confirmed: true, planId: plan.id, ...byCli });
    const id = createId();
    const failed = undoChange(nest, plan.id, {
      ...byCli,
      id,
      aroundStep: (action, run) => {
        if (action.action === "restore") throw new Error("simulated stop");
        return run();
      },
    });
    await expect(failed).rejects.toMatchObject({ code: "incomplete" });
    expect(await journal(id)).toMatchObject({ runner: null, done: [{ action: "move" }] });

    expect((await recoverUndo(nest, id, byCli))?.steps).toHaveLength(2);
    expect(await readFile(join(nest, "archive/plan.md"), "utf8")).toBe("# Old plan\n");
    expect(await running()).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createId } from "../../utils/id.js";
import { refreshNestCatalog } from "../catalog.js";
import { loadIdentityRecords, saveItemIdentityRecord } from "../item-identity-records.js";
import { auditRelativePath } from "../transfer-state.js";
import { listTrash } from "../trash.js";
import { deleteItem, deleteTrashEntry } from "../trash-delete.js";
import { TRASH_RELATIVE_DIR } from "../trash-state.js";
import {
  executeContentTransfer,
  listUnfinishedTransfers,
  planContentTransfer,
  recoverContentTransfer,
} from "../transfer.js";
import type { ContentTransferIfTaken } from "../transfer-types.js";
import { UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  listUnfinishedUndos,
  readPathsUndoChanges,
  readUndoEnd,
  readUndoPlaces,
  recoverUndo,
  undoChange,
} from "./undo.js";
import { UNDO_TRANSACTIONS_RELATIVE_DIR, UndoError, type UndoResult } from "./undo-types.js";
import { undoneBy } from "./undone-changes.js";

const PERSONAL_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f61";
const WORK_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f62";

let home = "";
let personal = "";
let work = "";

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "nido-undo-nests-"));
  personal = await makeNest("personal", PERSONAL_ID, "Personal");
  work = await makeNest("work", WORK_ID, "Work");
  await listNests(["personal", "work"]);
  await write(personal, "plans/Roadmap/page.md", "# Roadmap\n");
  await write(personal, "plans/Roadmap/budget.md", "Costs\n");
  await write(personal, "index.md", "[Roadmap](plans/Roadmap/page.md)\n");
  await write(work, "Roadmap/page.md", "# Old roadmap\n");
  for (const nest of [personal, work]) await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function makeNest(slug: string, id: string, displayName: string): Promise<string> {
  const root = join(home, "nests", slug);
  const metadata = { version: 1, id, displayName, purpose: "personal" };
  await write(root, ".nido/nest.json", JSON.stringify(metadata));
  return root;
}

async function listNests(slugs: string[]) {
  const ids: Record<string, string> = { personal: PERSONAL_ID, work: WORK_ID };
  const nests = slugs.map((slug) => ({ id: ids[slug], slug, path: `nests/${slug}` }));
  await write(home, ".nido/home.json", JSON.stringify({ version: 1, nests }));
}

async function write(root: string, path: string, content: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
}

const text = (root: string, path: string) => readFile(join(root, path), "utf8");
const exists = (root: string, path: string) => existsSync(join(root, path));
const options = () => ({ authority: "local-cli" as const, homePath: home });
const undo = (nest: string, id: string) => undoChange(nest, id, options());
const recover = (nest: string, id: string) => recoverUndo(nest, id, options());

/** Moves the item from Personal to Work and returns the move's ID. */
async function moveToWork(
  to = "Q1 roadmap",
  ifTaken?: ContentTransferIfTaken,
  from = "plans/Roadmap",
): Promise<string> {
  const folder = join(personal, dirname(from));
  const plan = await planContentTransfer("move", folder, basename(from), work, to, { ifTaken });
  expect(plan.conflicts).toEqual([]);
  const approval = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
  expect(await executeContentTransfer(plan, approval)).toMatchObject({ status: "complete" });
  return plan.id;
}

async function refusal(promise: Promise<unknown>): Promise<UndoError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof UndoError)) throw new Error(`expected an UndoError, got ${String(error)}`);
  return error;
}

async function expectInPersonal() {
  expect((await readdir(join(personal, "plans/Roadmap"))).sort()).toEqual(["budget.md", "page.md"]);
  expect(exists(work, "Q1 roadmap")).toBe(false);
}

async function expectInWork() {
  expect((await readdir(join(work, "Q1 roadmap"))).sort()).toEqual(["budget.md", "page.md"]);
  expect(exists(personal, "plans/Roadmap")).toBe(false);
}

/** Check that both Nests recorded the same undo and neither has unfinished work. */
async function expectSameRecord(result: UndoResult) {
  const path = `${UNDO_RECORDS_RELATIVE_DIR}/${result.id}.json`;
  expect(await text(personal, path)).toBe(await text(work, path));
  for (const nest of [personal, work]) {
    expect(await listUnfinishedUndos(nest)).toEqual({ undos: [], unreadable: [] });
  }
}

const sender = { kind: "browser", session: "a-session", browser: "Safari on iPhone" } as const;

/** Read the audit record from disk so we can check what each Nest saved. */
const saved = async (nest: string, folder: string, id: string | undefined): Promise<unknown> =>
  JSON.parse(await text(nest, `.nido/audit/${folder}/${id}.json`));

const nestOf = (name: string) => (name === "Personal" ? personal : work);

describe("undoing a move between Nests", () => {
  test.each([
    ["Personal", "Work"],
    ["Work", "Personal"],
  ])("works from %s, and its undo works from %s", async (first, second) => {
    const id = await moveToWork();
    await expectInWork();

    const undone = await undo(nestOf(first), id);

    await expectInPersonal();
    expect(undone.steps).toEqual([
      {
        action: "move",
        id: expect.any(String),
        from: "Q1 roadmap",
        to: "plans/Roadmap",
        fromNestId: WORK_ID,
        toNestId: PERSONAL_ID,
        fromNestName: "Work",
        toNestName: "Personal",
      },
    ]);
    expect(await text(personal, "index.md")).toBe("[Roadmap](plans/Roadmap/page.md)\n");
    await expectSameRecord(undone);
    for (const nest of [personal, work]) {
      expect((await refusal(undo(nest, id))).message).toBe(
        "Unable to undo: `Q1 roadmap` has changed since the original command ran.",
      );
    }
    await expectInPersonal();

    const redone = await undo(nestOf(second), undone.id);

    await expectInWork();
    await expectSameRecord(redone);
    // Each Nest finds the undo in force, wherever each one ran.
    for (const nest of [personal, work]) {
      expect(await undoneBy(nest, id)).toBeNull();
      expect(await undoneBy(nest, undone.id)).toEqual({ id: redone.id, finished: true });
    }
    const again = await undo(nestOf(first), redone.id);
    await expectInPersonal();
    for (const nest of [personal, work]) {
      expect(await undoneBy(nest, id)).toEqual({ id: undone.id, finished: true });
      expect(await undoneBy(nest, redone.id)).toEqual({ id: again.id, finished: true });
    }
  });

  test("keeps the IDs of a page, a file and a reference in a folder with several items", async () => {
    const pageId = createId();
    const page = `---\ntitle: Trip\nnido:\n  schema: nido.page.v1\n  id: ${pageId}\n---\n`;
    await write(personal, "plans/box/trip/page.md", page);
    await write(personal, "plans/box/data.csv", "a,b\n");
    const reference = { schema: "nido.reference.v1", target: "../notes" };
    await write(personal, "plans/box/link.nido-ref.json", JSON.stringify(reference));
    const fileId = createId();
    await saveItemIdentityRecord(personal, {
      schema: "nido.item-identity.v1",
      id: fileId,
      kind: "file",
      path: "plans/box/data.csv",
      status: "active",
    });
    await refreshNestCatalog(personal);
    const active = async (nest: string) =>
      (await loadIdentityRecords(nest))
        .filter(({ path, status }) => status === "active" && path.includes("box"))
        .map(({ id, path }) => [id, path])
        .sort();
    const before = await active(personal);
    expect(before).toContainEqual([fileId, "plans/box/data.csv"]);
    const id = await moveToWork("box", undefined, "plans/box");
    expect(await active(personal)).toEqual([]);

    const undone = await undo(personal, id);

    expect(await active(personal)).toEqual(before);
    expect(await active(work)).toEqual([]);
    expect(await text(personal, "plans/box/trip/page.md")).toBe(page);
    expect(exists(personal, "plans/box/link.nido-ref.json")).toBe(true);
    await undo(work, undone.id);
    expect((await active(work)).map(([recordId]) => recordId)).toContain(fileId);
  });

  test.each(["Personal", "Work"])(
    "brings back what Replace sent to trash, from %s",
    async (from) => {
      const id = await moveToWork("Roadmap", "replace");
      expect(await readPathsUndoChanges(nestOf(from), id, home)).toEqual(
        from === "Personal"
          ? { paths: ["plans/Roadmap"], other: { nestId: WORK_ID, paths: ["Roadmap"] } }
          : { paths: ["Roadmap"], other: { nestId: PERSONAL_ID, paths: ["plans/Roadmap"] } },
      );

      const undone = await undo(nestOf(from), id);

      expect(undone.steps.map((step) => step.action)).toEqual(["move", "restore"]);
      expect(undone.steps[1]).toMatchObject({ path: "Roadmap", nestId: WORK_ID });
      expect(await text(work, "Roadmap/page.md")).toBe("# Old roadmap\n");
      expect(await text(personal, "plans/Roadmap/page.md")).toBe("# Roadmap\n");

      const redone = await undo(nestOf(from), undone.id);

      expect(redone.steps.map((step) => step.action)).toEqual(["trash", "move"]);
      expect(await text(work, "Roadmap/page.md")).toBe("# Roadmap\n");
      expect(exists(personal, "plans/Roadmap")).toBe(false);
      await expectSameRecord(redone);
    },
  );

  test.each(["Personal", "Work"])(
    "records in both Nests which browser undid it and redid it from %s",
    async (from) => {
      const byBrowser = { authority: "local-api" as const, homePath: home, sender };
      const id = await moveToWork("Roadmap", "replace");

      const undone = await undoChange(nestOf(from), id, byBrowser);
      const redone = await undoChange(nestOf(from), undone.id, byBrowser);

      const expected = { authority: "local-api", sender };
      for (const result of [undone, redone]) {
        await expectSameRecord(result);
        const move = result.steps.find((step) => step.action === "move");
        for (const nest of [personal, work]) {
          expect(await saved(nest, "undos", result.id)).toMatchObject(expected);
          expect(await saved(nest, "transfers", move?.id)).toMatchObject(expected);
        }
      }
      expect(await saved(work, "restores", undone.steps[1]?.id)).toMatchObject(expected);
      expect(await saved(work, "trash", redone.steps[0]?.id)).toMatchObject(expected);
    },
  );

  test("names the Nests as the move recorded them, from either Nest, after a rename", async () => {
    const id = await moveToWork();
    for (const nest of [personal, work]) {
      const metadata = await text(nest, ".nido/nest.json");
      const renamed = metadata.replace(/"displayName":"(\w+)"/, '"displayName":"New $1"');
      await write(nest, ".nido/nest.json", renamed);
    }
    await write(personal, "plans/Roadmap", "taken\n");
    for (const nest of [personal, work]) {
      expect((await refusal(undo(nest, id))).message).toBe(
        "Unable to undo: `plans/Roadmap` already exists in `Personal`.",
      );
    }
    await rm(join(personal, "plans/Roadmap"));

    const undone = await undo(work, id);
    expect(undone.steps).toMatchObject([{ fromNestName: "Work", toNestName: "Personal" }]);
    // Redo uses the names recorded when undo moved the item back, after the rename.
    const redone = await undo(personal, undone.id);
    expect(redone.steps).toMatchObject([{ fromNestName: "New Personal", toNestName: "New Work" }]);
  });

  test.each(["Personal", "Work"])(
    "refuses from %s once the moved item was deleted for good, and keeps both records",
    async (from) => {
      const id = await moveToWork();
      await deleteItem(work, join(work, "Q1 roadmap"), { ...options(), confirmed: true });

      expect(await refusal(undo(nestOf(from), id))).toMatchObject({
        code: "changed",
        message: "Unable to undo: `Q1 roadmap` has changed since the original command ran.",
      });
      for (const nest of [personal, work]) {
        expect(await saved(nest, "transfers", id)).toMatchObject({ id, outcome: "complete" });
        expect(await readUndoPlaces(nest, createId(), id)).toBeNull();
        expect(await listUnfinishedUndos(nest)).toEqual({ undos: [], unreadable: [] });
      }
      expect(exists(personal, "plans/Roadmap")).toBe(false);
    },
  );

  test.each(["Personal", "Work"])(
    "refuses a redo from %s once the item was deleted for good after its undo",
    async (from) => {
      const undone = await undo(personal, await moveToWork());
      await deleteItem(personal, join(personal, "plans/Roadmap"), {
        ...options(),
        confirmed: true,
      });

      expect(await refusal(undo(nestOf(from), undone.id))).toMatchObject({ code: "changed" });
      await expectSameRecord(undone);
      for (const nest of [personal, work]) {
        expect(await readUndoEnd(nest, undone.id)).toEqual({ complete: undone });
        expect(await readUndoPlaces(nest, createId(), undone.id)).toBeNull();
      }
      expect(exists(work, "Q1 roadmap")).toBe(false);
    },
  );

  test.each(["Personal", "Work"])(
    "refuses from %s once the item that Replace moved to trash was deleted for good",
    async (from) => {
      const id = await moveToWork("Roadmap", "replace");
      const [replaced] = await listTrash(work);
      await deleteTrashEntry(work, replaced!.id, { ...options(), confirmed: true });

      expect(await refusal(undo(nestOf(from), id))).toMatchObject({
        code: "not-in-trash",
        reason: "deleted",
      });
      expect(await text(work, "Roadmap/page.md")).toBe("# Roadmap\n");
      expect(exists(personal, "plans/Roadmap")).toBe(false);
    },
  );

  test("doesn't report an item as gone, or at its old path, after it went to the other Nest", async () => {
    const plan = await planContentTransfer("move", personal, "plans/Roadmap", personal, "Plan");
    const approval = { confirmed: true, planId: plan.id, authority: "local-cli" } as const;
    expect((await executeContentTransfer(plan, approval)).status).toBe("complete");
    await moveToWork("Q1 roadmap", undefined, "Plan");
    await saveItemIdentityRecord(personal, {
      schema: "nido.item-identity.v1",
      id: createId(),
      kind: "container",
      path: "Plan",
      status: "active",
    });
    await mkdir(join(personal, TRASH_RELATIVE_DIR), { recursive: true });

    expect(await refusal(undo(personal, plan.id))).toMatchObject({ code: "changed", reason: null });
    await write(personal, "plans/Roadmap/page.md", "# Another roadmap\n");
    expect(await readUndoPlaces(personal, createId(), plan.id)).toEqual({ item: null });
  });

  test.each(["Personal", "Work"])("refuses from %s, changing nothing", async (from) => {
    const id = await moveToWork();
    await write(personal, "plans/Roadmap", "taken\n");
    const taken = await refusal(undo(nestOf(from), id));
    expect(taken.reason).toBe("name-taken");
    expect(taken.message).toBe("Unable to undo: `plans/Roadmap` already exists in `Personal`.");
    expect(await text(personal, "plans/Roadmap")).toBe("taken\n");
    await rm(join(personal, "plans/Roadmap"));
    await expectInWork();

    await write(work, "Q1 roadmap/budget.md", "New costs\n");
    expect((await refusal(undo(nestOf(from), id))).code).toBe("changed");
    expect(await text(work, "Q1 roadmap/budget.md")).toBe("New costs\n");
    await expectInWork();
  });

  const inWork = `Unable to move \`Q1 roadmap\` back to \`Personal\` because that Nest can't be found.`;
  const inPersonal = `Unable to move \`Q1 roadmap\` back from \`Work\` because that Nest can't be found.`;

  test("names the other Nest when it can't be found", async () => {
    const id = await moveToWork();
    const expectMissing = async (nest: string, message: string) => {
      const error = await refusal(undo(nest, id));
      expect([error.code, error.message]).toEqual(["other-nest", message]);
    };

    await listNests(["work"]);
    await expectMissing(work, inWork);
    await listNests(["personal"]);
    await expectMissing(personal, inPersonal);
    await listNests(["personal", "work"]);

    await rename(personal, join(home, "away"));
    await expectMissing(work, inWork);
    await rename(join(home, "away"), personal);

    // The folder still exists, but it now belongs to a different Nest.
    const nestJson = await text(personal, ".nido/nest.json");
    await write(personal, ".nido/nest.json", nestJson.replace(PERSONAL_ID, createId()));
    await expectMissing(work, inWork);
    await write(personal, ".nido/nest.json", nestJson);

    const noHome = undoChange(work, id, { authority: "local-cli" });
    expect((await refusal(noHome)).message).toBe(inWork);
    await expectInWork();
    await undo(work, id);
    await expectInPersonal();
  });

  test("says that a move that didn't finish needs recovery, in either Nest", async () => {
    const id = await moveToWork();
    for (const nest of [personal, work]) {
      const path = auditRelativePath(id);
      const record = JSON.parse(await text(nest, path)) as object;
      await write(nest, path, JSON.stringify({ ...record, outcome: "interrupted" }));
    }
    for (const nest of [personal, work]) {
      const error = await refusal(undo(nest, id));
      expect([error.code, error.message]).toEqual([
        "unfinished",
        "Unable to undo: the change to `Q1 roadmap` didn't finish. Recover it first.",
      ]);
    }
  });

  test("runs once when both Nests undo it at the same time", async () => {
    const id = await moveToWork();

    const ended = await Promise.allSettled([undo(personal, id), undo(work, id)]);

    expect(ended.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const failed = ended.find((result) => result.status === "rejected");
    expect(failed?.reason).toMatchObject({ code: "changed" });
    await expectInPersonal();
  });
});

describe("recovering an undo between Nests", () => {
  /** Start undo in a child process that exits abruptly while moving the item back. */
  async function killedUndo(nest: string, changeId: string, stage: string): Promise<string> {
    const id = createId();
    const script = `
      const { undoChange } = await import(${JSON.stringify(import.meta.resolve("./undo.js"))});
      const { nodeFileSystem } = await import(${JSON.stringify(import.meta.resolve("../../filesystem/filesystem.js"))});
      const [nest, homePath, changeId, id, stage] = process.argv.slice(1);
      let moving = false;
      const run = nodeFileSystem[stage];
      nodeFileSystem[stage] = async (...args) => {
        const result = await run.apply(nodeFileSystem, args);
        if (moving) {
          process.kill(process.pid, "SIGKILL");
          await new Promise(() => {});
        }
        return result;
      };
      const onMove = () => { moving = true; };
      await undoChange(nest, changeId, { authority: "local-api", sender: ${JSON.stringify(sender)}, homePath, id, onMove });
    `;
    const child = Bun.spawn([process.execPath, "-e", script, nest, home, changeId, id, stage], {
      stderr: "inherit",
    });
    expect(await child.exited).not.toBe(0);
    return id;
  }

  test.each([
    ["Personal", "copyFileExclusive"],
    ["Work", "copyFileExclusive"],
    ["Personal", "removeFile"],
    ["Work", "removeFile"],
  ])(
    "finishes one started in %s and killed at %s",
    async (from, stage) => {
      const changeId = await moveToWork("Roadmap", "replace");
      const id = await killedUndo(nestOf(from), changeId, stage);
      expect((await listUnfinishedUndos(nestOf(from))).undos).toMatchObject([
        { id, running: false },
      ]);
      expect(await recover(from === "Personal" ? work : personal, id)).toBeNull();

      const recovered = await recover(nestOf(from), id);

      expect(recovered?.steps.map((step) => step.action)).toEqual(["move", "restore"]);
      const names = { fromNestName: "Work", toNestName: "Personal" };
      expect(recovered?.steps[0]).toMatchObject(names);
      // If removal had started, recovery finishes the move with the original sender.
      // If the copy rolled back, recovery starts a new move without a sender.
      const byBrowser = { authority: "local-api", sender };
      const byRecovery = { authority: "local-cli", sender: null };
      for (const nest of [personal, work]) {
        expect(await saved(nest, "undos", id)).toMatchObject({ ...byBrowser, recovered: true });
        expect(await saved(nest, "transfers", recovered?.steps[0]?.id)).toMatchObject(
          stage === "removeFile" ? byBrowser : byRecovery,
        );
      }
      expect(await saved(work, "restores", recovered?.steps[1]?.id)).toMatchObject(byRecovery);
      expect(await text(work, "Roadmap/page.md")).toBe("# Old roadmap\n");
      expect(await text(personal, "plans/Roadmap/budget.md")).toBe("Costs\n");
      await expectSameRecord(recovered!);
      await undo(personal, id);
      expect(await text(work, "Roadmap/page.md")).toBe("# Roadmap\n");
    },
    60_000,
  );

  const interrupted = (nest: string, undoId: string) => ({
    code: "unfinished",
    message: "An earlier undo was interrupted.",
    undoId,
    nestRoot: nest,
    isDamaged: false,
  });

  test.each(["Personal", "Work"])(
    "refuses another undo while one started in %s is unfinished, and then recovers it",
    async (first) => {
      const changeId = await moveToWork();
      const id = await killedUndo(nestOf(first), changeId, "copyFileExclusive");
      // A place can't say which Nest it's in, so both Nests answer that they don't know.
      expect(await readUndoPlaces(nestOf(first), id, changeId)).toEqual({ item: null });
      for (const nest of [personal, work]) {
        expect(await readUndoPlaces(nest, createId(), changeId)).toBeNull();
      }
      await rm(join(personal, "plans/Roadmap"), { recursive: true });

      for (const nest of [personal, work]) {
        expect(await refusal(undo(nest, changeId))).toMatchObject(interrupted(nestOf(first), id));
      }
      await expectInWork();

      const recovered = await recover(nestOf(first), id);

      await expectInPersonal();
      await expectSameRecord(recovered!);
    },
    60_000,
  );

  test.each(["Personal", "Work"])(
    "refuses to undo the move again while a redo started in %s is unfinished",
    async (first) => {
      const changeId = await moveToWork();
      const undone = await undo(personal, changeId);
      const id = await killedUndo(nestOf(first), undone.id, "copyFileExclusive");
      await rm(join(work, "Q1 roadmap"), { recursive: true });

      // The unfinished redo must block all three IDs, including the undo's own move ID.
      for (const relatedId of [changeId, undone.id, undone.steps[0]!.id]) {
        for (const nest of [personal, work]) {
          expect(await refusal(undo(nest, relatedId))).toMatchObject(
            interrupted(nestOf(first), id),
          );
        }
      }
      await expectInPersonal();

      await recover(nestOf(first), id);
      await expectInWork();
    },
    60_000,
  );

  test("names an undo journal that can't be read, and lists and recovers it as unreadable", async () => {
    const changeId = await moveToWork();
    const id = createId();
    const path = `${UNDO_TRANSACTIONS_RELATIVE_DIR}/${id}.json`;
    await write(personal, path, "{");

    const damaged = {
      code: "unfinished",
      message: `An earlier undo was interrupted and its file is damaged. You can undo again after deleting \`${path}\`.`,
      undoId: id,
      nestRoot: personal,
      isDamaged: true,
      reason: "earlier-undo",
    };
    expect(await readUndoEnd(personal, id)).toEqual({ stopped: null });
    for (const [nest, changed] of [
      [work, changeId],
      [personal, changeId],
      [personal, id],
    ] as const) {
      expect(await refusal(undo(nest, changed))).toMatchObject(damaged);
    }
    await expectInWork();

    expect(await listUnfinishedUndos(personal)).toEqual({
      undos: [],
      unreadable: [{ id, path, message: expect.stringMatching(/^Malformed undo transaction: "/) }],
    });
    expect(await listUnfinishedUndos(work)).toEqual({ undos: [], unreadable: [] });
    await expect(recover(personal, id)).rejects.toThrow(
      `Unable to read undo "${id}" (\`${path}\`): Malformed undo transaction: "`,
    );
    expect(await recover(work, id)).toBeNull();

    await write(personal, path, "{}");
    await expect(recover(personal, id)).rejects.toThrow(
      `Unable to read undo "${id}" (\`${path}\`): Invalid undo transaction: `,
    );
    await rm(join(personal, path));
    await undo(work, changeId);
    await expectInPersonal();
  });

  test.each(["Personal", "Work"])(
    "ends an undo started in %s when an original changed, and names what it kept",
    async (first) => {
      const changeId = await moveToWork();
      const id = await killedUndo(nestOf(first), changeId, "copyFileExclusive");
      const [copied] = await readdir(join(personal, "plans/Roadmap"));
      const original = await text(work, `Q1 roadmap/${copied}`);
      await write(work, `Q1 roadmap/${copied}`, "edited\n");

      const error = await refusal(recover(nestOf(first), id));

      expect(error).toMatchObject({
        code: "refused",
        message: "Unable to undo: `plans/Roadmap` already exists in `Personal`.",
        keptPaths: [`plans/Roadmap/${copied}`],
      });
      expect(await text(personal, `plans/Roadmap/${copied}`)).toBe(original);
      expect(await text(work, `Q1 roadmap/${copied}`)).toBe("edited\n");
      for (const nest of [personal, work]) {
        expect(await listUnfinishedUndos(nest)).toEqual({ undos: [], unreadable: [] });
        expect(await listUnfinishedTransfers(nest)).toEqual({ transfers: [], unreadable: [] });
        expect((await refusal(undo(nest, changeId))).message).toBe(
          "Unable to undo: `Q1 roadmap` has changed since the original command ran.",
        );
      }

      await write(work, `Q1 roadmap/${copied}`, original);
      await rm(join(personal, "plans/Roadmap"), { recursive: true });
      await undo(nestOf(first), changeId);
      await expectInPersonal();
    },
    60_000,
  );

  describe("deleting a damaged journal", () => {
    /** Stops an undo, damages its journal, checks that it blocks undos, and deletes it. */
    async function stoppedWithoutJournal(first: string, changeId: string, stage: string) {
      const id = await killedUndo(nestOf(first), changeId, stage);
      const journal = join(nestOf(first), UNDO_TRANSACTIONS_RELATIVE_DIR, `${id}.json`);
      await writeFile(journal, "{");
      expect((await refusal(undo(work, changeId))).code).toBe("unfinished");
      await rm(journal);
      const { transfers } = await listUnfinishedTransfers(personal);
      expect(transfers).toMatchObject([{ operation: "move", targetPath: "plans/Roadmap" }]);
      return transfers[0]!.id;
    }
    async function expectBothHaveIt() {
      for (const folder of [join(personal, "plans/Roadmap"), join(work, "Q1 roadmap")]) {
        expect((await readdir(folder)).sort()).toEqual(["budget.md", "page.md"]);
      }
    }
    async function expectComplete() {
      await expectInPersonal();
      expect(await text(personal, "plans/Roadmap/page.md")).toBe("# Roadmap\n");
      expect(await text(personal, "plans/Roadmap/budget.md")).toBe("Costs\n");
      expect((await listUnfinishedTransfers(personal)).transfers).toEqual([]);
    }

    test.each([
      ["Personal", "Work"],
      ["Work", "Personal"],
    ])(
      "loses no file when its move from %s is recovered after an undo from %s",
      async (first, second) => {
        const changeId = await moveToWork();
        const transferId = await stoppedWithoutJournal(first, changeId, "copyFileExclusive");
        // The half copy still has the name.
        expect((await refusal(undo(nestOf(second), changeId))).code).toBe("refused");
        await rm(join(personal, "plans/Roadmap"), { recursive: true });
        await undo(nestOf(second), changeId);
        await expectInPersonal();

        await recoverContentTransfer(personal, transferId);

        await expectComplete();
      },
      60_000,
    );

    test("allows the undo again once its half-finished move was rolled back", async () => {
      const changeId = await moveToWork();
      const transferId = await stoppedWithoutJournal("Personal", changeId, "copyFileExclusive");
      await recoverContentTransfer(personal, transferId);
      await expectInWork();
      await undo(work, changeId);
      await expectComplete();
    }, 60_000);

    test("loses no file when the whole item had been copied", async () => {
      const changeId = await moveToWork();
      const transferId = await stoppedWithoutJournal("Work", changeId, "removeFile");
      await expectBothHaveIt();
      expect((await refusal(undo(personal, changeId))).code).toBe("refused");
      await rm(join(personal, "plans/Roadmap"), { recursive: true });
      await undo(personal, changeId);
      await recoverContentTransfer(personal, transferId);
      await expectComplete();
    }, 60_000);

    test("loses no file when part of the original had been removed", async () => {
      const changeId = await moveToWork();
      const transferId = await stoppedWithoutJournal("Work", changeId, "removeFile");
      await expectBothHaveIt();
      await rm(join(work, "Q1 roadmap/page.md"));
      expect((await refusal(undo(personal, changeId))).code).toBe("changed");
      await recoverContentTransfer(personal, transferId);
      await expectComplete();
    }, 60_000);
  });

  test("records what recovery kept in both Nests", async () => {
    const changeId = await moveToWork();
    await killedUndo(work, changeId, "copyFileExclusive");
    const [copied] = await readdir(join(personal, "plans/Roadmap"));
    await rm(join(work, "Q1 roadmap", copied!));
    const [stopped] = (await listUnfinishedTransfers(personal)).transfers;

    await recoverContentTransfer(personal, stopped!.id);

    const ended = { outcome: "rolled-back", keptPaths: [`plans/Roadmap/${copied}`] };
    for (const nest of [personal, work]) {
      expect(await saved(nest, "transfers", stopped!.id)).toMatchObject(ended);
      expect((await refusal(undo(nest, stopped!.id))).message).toBe(
        "Unable to undo: Nido recovered the change to `plans/Roadmap` but can't tell whether it replaced anything.",
      );
    }
  }, 60_000);

  test("recovery keeps files and empty folders that were moved back by hand after the undo stopped, and ends", async () => {
    // The undo creates this folder before it copies the first file.
    await mkdir(join(personal, "plans/Roadmap/archive"));
    const changeId = await moveToWork("Roadmap", "replace");
    const id = await killedUndo(personal, changeId, "copyFileExclusive");
    await rm(join(personal, "plans/Roadmap"), { recursive: true });
    await rename(join(work, "Roadmap"), join(personal, "plans/Roadmap"));
    // Reuse the filenames in Work with different contents.
    await write(work, "Roadmap/page.md", "# Old roadmap\n");
    await write(work, "Roadmap/budget.md", "Old costs\n");

    const error = await refusal(recover(personal, id));

    expect(error).toMatchObject({
      code: "refused",
      keptPaths: ["plans/Roadmap/archive", "plans/Roadmap/budget.md", "plans/Roadmap/page.md"],
    });
    expect(exists(personal, "plans/Roadmap/archive")).toBe(true);
    expect(await text(personal, "plans/Roadmap/page.md")).toBe("# Roadmap\n");
    expect(await text(personal, "plans/Roadmap/budget.md")).toBe("Costs\n");
    expect(await text(work, "Roadmap/page.md")).toBe("# Old roadmap\n");
    expect(await listUnfinishedUndos(personal)).toEqual({ undos: [], unreadable: [] });
    expect(await listUnfinishedTransfers(personal)).toEqual({ transfers: [], unreadable: [] });
  }, 60_000);

  test("recovery keeps what the undo had copied once the item was deleted for good in the other Nest", async () => {
    const changeId = await moveToWork();
    const id = await killedUndo(personal, changeId, "copyFileExclusive");
    const [copied] = await readdir(join(personal, "plans/Roadmap"));
    await deleteItem(work, join(work, "Q1 roadmap"), { ...options(), confirmed: true });
    expect(await listUnfinishedUndos(personal)).toMatchObject({ undos: [{ id }] });
    expect(await readUndoPlaces(personal, id, changeId)).toEqual({ item: null });

    expect(await refusal(recover(personal, id))).toMatchObject({
      code: "refused",
      keptPaths: [`plans/Roadmap/${copied}`],
    });

    expect(await readdir(join(personal, "plans/Roadmap"))).toEqual([copied!]);
    for (const nest of [personal, work]) {
      expect(await listUnfinishedUndos(nest)).toEqual({ undos: [], unreadable: [] });
    }
  }, 60_000);

  test("writes both records when the other Nest's couldn't be written", async () => {
    const changeId = await moveToWork();
    await write(work, UNDO_RECORDS_RELATIVE_DIR, "");
    const error = await refusal(undo(personal, changeId));
    expect(error.code).toBe("incomplete");
    await expectInPersonal();
    await rm(join(work, UNDO_RECORDS_RELATIVE_DIR));

    const recovered = await recover(personal, error.partial!.id);

    await expectSameRecord(recovered!);
  });

  test("keeps the undo for later while the other Nest can't be found", async () => {
    const changeId = await moveToWork();
    const id = await killedUndo(personal, changeId, "copyFileExclusive");
    await listNests(["personal"]);

    expect((await refusal(recover(personal, id))).message).toBe(
      `Unable to move \`Q1 roadmap\` back from \`Work\` because that Nest can't be found.`,
    );

    await listNests(["personal", "work"]);
    await recover(personal, id);
    await expectInPersonal();
  }, 60_000);

  test("runs once when two recoveries start together, and lists it as running meanwhile", async () => {
    const changeId = await moveToWork();
    const id = await killedUndo(personal, changeId, "copyFileExclusive");
    const listed: unknown[] = [];
    const watching = {
      ...options(),
      onMove: () => {
        listed.push(listUnfinishedUndos(personal).then(({ undos }) => undos));
      },
    };

    const ended = await Promise.allSettled([
      recoverUndo(personal, id, watching),
      recoverUndo(personal, id, watching),
    ]);

    const finished = ended.filter((result) => result.status === "fulfilled" && result.value);
    expect(finished).toHaveLength(1);
    for (const result of ended) {
      if (result.status === "rejected") {
        expect(result.reason).toMatchObject({
          message: `Unable to recover "${id}": it's still running.`,
        });
      }
    }
    expect(await Promise.all(listed)).toEqual([[expect.objectContaining({ id, running: true })]]);
    await expectInPersonal();
    expect(await readdir(join(personal, UNDO_TRANSACTIONS_RELATIVE_DIR))).toEqual([]);
  }, 60_000);
});

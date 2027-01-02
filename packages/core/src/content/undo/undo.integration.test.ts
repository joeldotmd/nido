import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, normalize } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { createId } from "../../utils/id.js";
import { refreshNestCatalog } from "../catalog.js";
import { isChangeRunning } from "../change-runner.js";
import { saveItemIdentityRecord } from "../item-identity-records.js";
import { renamePage } from "../page-rename.js";
import { transactionRelativePath } from "../transfer-state.js";
import { listTrash, moveToTrash } from "../trash.js";
import { deleteItem, deleteTrashEntry } from "../trash-delete.js";
import { restoreFromTrash, restoreTrashEntry } from "../trash-restore.js";
import {
  executeContentTransfer,
  listUnfinishedTransfers,
  planContentTransfer,
  recoverContentTransfer,
} from "../transfer.js";
import type {
  ContentTransferIfTaken,
  ContentTransferOperation,
  TransferFileSystem,
} from "../transfer-types.js";
import { parseUploadPlan, receiveUpload, type UploadFile } from "../upload.js";
import { UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  listUnfinishedUndos,
  readPathsUndoChanges,
  readUndoEnd,
  readUndoPlaces,
  recoverUndo,
  undoChange,
} from "./undo.js";
import {
  UNDO_TRANSACTIONS_RELATIVE_DIR,
  UndoError,
  UndoJournalSchema,
  UndoRecordSchema,
  type UndoJournal,
} from "./undo-types.js";

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-undo-"));
  await mkdir(join(nest, ".nido"));
  const files: Record<string, string> = {
    "inbox/notes.md": "# Notes\n\nSee [the plan](plan.md).\n",
    "inbox/plan.md": "# Plan\n",
    "archive/notes.md": "old notes\n",
    "index.md": "[Notes](inbox/notes.md)\n",
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(nest, path)), { recursive: true });
    await writeFile(join(nest, path), content);
  }
  await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const byCli = { authority: "local-cli" as const };
const text = (path: string) => readFile(join(nest, path), "utf8");
const exists = (path: string) => existsSync(join(nest, path));

/** The change ID a result returned, or the test fails. */
function changeIdOf(result: { changeId?: string | null }): string {
  if (!result.changeId) throw new Error("expected the result to have a change ID");
  return result.changeId;
}

async function* uploadFiles(files: Record<string, string>): AsyncGenerator<UploadFile> {
  for (const [path, content] of Object.entries(files)) {
    yield {
      path,
      content: (async function* () {
        yield Buffer.from(content);
      })(),
    };
  }
}

async function transfer(
  operation: ContentTransferOperation,
  from: string,
  to: string,
  ifTaken?: ContentTransferIfTaken,
) {
  const plan = await planContentTransfer(
    operation,
    join(nest, dirname(from)),
    basename(from),
    nest,
    to,
    { ifTaken },
  );
  expect(plan.conflicts).toEqual([]);
  const result = await executeContentTransfer(plan, {
    confirmed: true,
    planId: plan.id,
    authority: "local-cli",
  });
  if (result.status !== "complete") throw new Error(`transfer ${result.status}`);
  return result;
}

async function refusal(promise: Promise<unknown>): Promise<UndoError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof UndoError)) throw new Error(`expected an UndoError, got ${String(error)}`);
  return error;
}

describe("undoChange", () => {
  test("moves a moved item back, with its links updated again, and undoing the undo redoes it", async () => {
    const moved = await transfer("move", "inbox/notes.md", "archive/meeting-notes.md");
    expect(await text("index.md")).toBe("[Notes](archive/meeting-notes.md)\n");

    const undo = await undoChange(nest, moved.id, byCli);

    expect(undo.undid).toBe(moved.id);
    expect(undo.steps).toEqual([
      {
        action: "move",
        id: expect.any(String),
        from: "archive/meeting-notes.md",
        to: "inbox/notes.md",
      },
    ]);
    expect(exists("archive/meeting-notes.md")).toBe(false);
    // The opposite move updates links again, so they still reach their items, but as the move
    // left them written: the exact text comes back only with an undo from history.
    expect(await text("inbox/notes.md")).toContain("[the plan](../inbox/plan.md)");
    expect(await text("index.md")).toBe("[Notes](inbox/notes.md)\n");
    const record = UndoRecordSchema.parse(
      JSON.parse(await readFile(join(nest, UNDO_RECORDS_RELATIVE_DIR, `${undo.id}.json`), "utf8")),
    );
    expect(record).toMatchObject({ undoes: moved.id, recovered: false, authority: "local-cli" });

    const redo = await undoChange(nest, undo.id, byCli);

    expect(redo.steps).toEqual([
      {
        action: "move",
        id: expect.any(String),
        from: "inbox/notes.md",
        to: "archive/meeting-notes.md",
      },
    ]);
    expect(exists("inbox/notes.md")).toBe(false);
    expect(await text("index.md")).toBe("[Notes](archive/meeting-notes.md)\n");
  });

  test("renames a renamed item back", async () => {
    const renamed = await transfer("move", "inbox/plan.md", "inbox/roadmap.md");

    await undoChange(nest, renamed.id, byCli);

    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    expect(exists("inbox/roadmap.md")).toBe(false);
  });

  test("moves back a move that replaced an item, then restores that item", async () => {
    const moved = await transfer("move", "inbox/notes.md", "archive/notes.md", "replace");
    expect(moved.replaced).toBeDefined();

    const undo = await undoChange(nest, moved.id, byCli);

    expect(undo.steps.map((step) => step.action)).toEqual(["move", "restore"]);
    expect(await text("inbox/notes.md")).toContain("# Notes");
    expect(await text("archive/notes.md")).toBe("old notes\n");
    expect(await listTrash(nest)).toEqual([]);

    await undoChange(nest, undo.id, byCli);

    expect(exists("inbox/notes.md")).toBe(false);
    expect(await text("archive/notes.md")).toContain("# Notes");
    expect((await listTrash(nest)).map((row) => row.path)).toEqual(["archive/notes.md"]);
  });

  test("moves a copy to the trash, and undoing that brings the copy back", async () => {
    const copied = await transfer("copy", "inbox/plan.md", "archive/plan.md");

    const undo = await undoChange(nest, copied.id, byCli);

    expect(undo.steps).toEqual([
      { action: "trash", id: expect.any(String), path: "archive/plan.md" },
    ]);
    expect(exists("archive/plan.md")).toBe(false);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    expect((await listTrash(nest)).map((row) => row.path)).toEqual(["archive/plan.md"]);

    await undoChange(nest, undo.id, byCli);

    expect(await text("archive/plan.md")).toBe("# Plan\n");
    expect(await listTrash(nest)).toEqual([]);
  });

  test("moves a copy to the trash after typing in the original or in a file whose links it updated", async () => {
    for (const [path, content] of Object.entries({
      "trip-plan/page.md": "[[itinerary]]\n",
      "trip-plan/days/itinerary.md": "# Itinerary\n",
      "other.md": "[[itinerary]]\n",
    })) {
      await mkdir(dirname(join(nest, path)), { recursive: true });
      await writeFile(join(nest, path), content);
    }
    for (const path of ["trip-plan", "trip-plan/days/itinerary.md"]) {
      await saveItemIdentityRecord(nest, {
        schema: "nido.item-identity.v1",
        id: createId(),
        kind: "page",
        path,
        status: "active",
      });
    }
    const copied = await transfer("copy", "trip-plan", "archive/trip-plan");
    expect(await text("trip-plan/page.md")).toBe("[[trip-plan/days/itinerary]]\n");
    expect(await text("other.md")).toBe("[[trip-plan/days/itinerary]]\n");
    await writeFile(join(nest, "trip-plan/page.md"), "[[trip-plan/days/itinerary]], typed\n");
    await writeFile(join(nest, "other.md"), "[[trip-plan/days/itinerary]], typed\n");

    const undo = await undoChange(nest, copied.id, byCli);

    expect(undo.steps).toEqual([
      { action: "trash", id: expect.any(String), path: "archive/trip-plan" },
    ]);
    expect(exists("archive/trip-plan")).toBe(false);
    expect((await listTrash(nest)).map((row) => row.path)).toEqual(["archive/trip-plan"]);
    expect(await text("trip-plan/page.md")).toBe("[[trip-plan/days/itinerary]], typed\n");
    expect(await text("other.md")).toBe("[[trip-plan/days/itinerary]], typed\n");

    await undoChange(nest, undo.id, byCli);

    expect(await text("archive/trip-plan/page.md")).toBe("[[archive/trip-plan/days/itinerary]]\n");
    expect(await listTrash(nest)).toEqual([]);
  });

  test("refuses, changing nothing, to undo a copy that changed since", async () => {
    const copied = await transfer("copy", "inbox/plan.md", "archive/plan.md");
    await writeFile(join(nest, "archive/plan.md"), "# Plan, edited\n");

    const error = await refusal(undoChange(nest, copied.id, byCli));

    expect(error.message).toBe(
      "Unable to undo: `archive/plan.md` has changed since the original command ran.",
    );
    expect(await text("archive/plan.md")).toBe("# Plan, edited\n");
  });

  test("restores a trashed item, and undoing that moves it to the trash again", async () => {
    const entry = await moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);

    const undo = await undoChange(nest, entry.id, byCli);

    expect(undo.steps).toEqual([
      { action: "restore", id: expect.any(String), path: "inbox/plan.md" },
    ]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");

    await undoChange(nest, undo.id, byCli);

    expect(exists("inbox/plan.md")).toBe(false);
    expect((await listTrash(nest)).map((row) => row.path)).toEqual(["inbox/plan.md"]);
  });

  test("moves a restored item back to the trash, by the restore's own ID", async () => {
    const entry = await moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);
    const restored = await restoreTrashEntry(nest, entry.id, byCli);

    await undoChange(nest, changeIdOf(restored), byCli);

    expect(exists("inbox/plan.md")).toBe(false);
    expect((await listTrash(nest)).map((row) => row.path)).toEqual(["inbox/plan.md"]);
  });

  test("sends what an upload's Replace put in place to the trash and restores the old item", async () => {
    const uploaded = await receiveUpload(
      nest,
      parseUploadPlan({ folder: "inbox", choices: { "plan.md": "replace" } }),
      uploadFiles({ "plan.md": "# New plan\n" }),
      { authority: "local-api" },
    );

    const undo = await undoChange(nest, changeIdOf(uploaded), byCli);

    expect(undo.steps.map((step) => step.action)).toEqual(["trash", "restore"]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");

    await undoChange(nest, undo.id, byCli);

    expect(await text("inbox/plan.md")).toBe("# New plan\n");
  });

  test("sends what an upload's Merge added and replaced to the trash, and restores the old items", async () => {
    const uploaded = await receiveUpload(
      nest,
      parseUploadPlan({ folder: ".", choices: { inbox: "merge" } }),
      uploadFiles({
        "inbox/plan.md": "# New plan\n",
        "inbox/agenda.md": "# Agenda\n",
        "inbox/2027/goals.md": "# Goals\n",
      }),
      { authority: "local-api" },
    );
    expect(await readdir(join(nest, "inbox"))).toContain("agenda.md");

    const undo = await undoChange(nest, changeIdOf(uploaded), byCli);

    expect(undo.steps).toEqual([
      { action: "trash", id: expect.any(String), path: "inbox/agenda.md" },
      { action: "trash", id: expect.any(String), path: "inbox/2027" },
      { action: "trash", id: expect.any(String), path: "inbox/plan.md" },
      { action: "restore", id: expect.any(String), path: "inbox/plan.md" },
    ]);
    expect((await readdir(join(nest, "inbox"))).sort()).toEqual(["notes.md", "plan.md"]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");

    await undoChange(nest, undo.id, byCli);

    expect((await readdir(join(nest, "inbox"))).sort()).toEqual([
      "2027",
      "agenda.md",
      "notes.md",
      "plan.md",
    ]);
    expect(await text("inbox/plan.md")).toBe("# New plan\n");
    expect(await text("inbox/2027/goals.md")).toBe("# Goals\n");
  });

  test("sends what a plain upload added to the trash, leaving what was there before", async () => {
    const uploaded = await receiveUpload(
      nest,
      parseUploadPlan({ folder: "inbox", choices: { "plan.md": "keep-both" } }),
      uploadFiles({ "plan.md": "# New plan\n", "photos/map.png": "map" }),
      { authority: "local-api" },
    );

    const undo = await undoChange(nest, changeIdOf(uploaded), byCli);

    expect((await readdir(join(nest, "inbox"))).sort()).toEqual(["notes.md", "plan.md"]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    // Redo restores the original files from the trash.
    expect((await listTrash(nest)).map((row) => row.path).sort()).toEqual([
      "inbox/photos",
      "inbox/plan (2).md",
    ]);
    await undoChange(nest, undo.id, byCli);
    expect(await text("inbox/plan (2).md")).toBe("# New plan\n");
    expect(await text("inbox/photos/map.png")).toBe("map");
  });

  test("refuses to undo a plain upload when a file was added to its folder since", async () => {
    const uploaded = await receiveUpload(
      nest,
      parseUploadPlan({ folder: "inbox" }),
      uploadFiles({ "photos/map.png": "map", "agenda.md": "# Agenda\n" }),
      { authority: "local-api" },
    );
    await writeFile(join(nest, "inbox/photos/mine.png"), "mine");

    const error = await refusal(undoChange(nest, changeIdOf(uploaded), byCli));

    expect(error.message).toBe(
      "Unable to undo: `inbox/photos` has changed since the original command ran.",
    );
    expect(await text("inbox/photos/mine.png")).toBe("mine");
    expect(await text("inbox/agenda.md")).toBe("# Agenda\n");
    expect(await listTrash(nest)).toEqual([]);
  });

  test("sends everything a mixed upload added to the trash, its Merge's and the rest", async () => {
    const uploaded = await receiveUpload(
      nest,
      parseUploadPlan({ folder: ".", choices: { inbox: "merge", "index.md": "keep-both" } }),
      uploadFiles({
        "inbox/agenda.md": "# Agenda\n",
        "fresh.md": "# Fresh\n",
        "newdir/a.md": "# A\n",
        "index.md": "# Another index\n",
      }),
      { authority: "local-api" },
    );
    expect(await readdir(nest)).toContain("index (2).md");

    const undo = await undoChange(nest, changeIdOf(uploaded), byCli);

    expect(undo.steps.map((step) => `${step.action} ${"path" in step ? step.path : ""}`)).toEqual([
      "trash index (2).md",
      "trash newdir",
      "trash fresh.md",
      "trash inbox/agenda.md",
    ]);
    expect((await readdir(nest)).sort()).toEqual([".nido", "archive", "inbox", "index.md"]);
    expect((await readdir(join(nest, "inbox"))).sort()).toEqual(["notes.md", "plan.md"]);
    expect(await text("index.md")).toBe("[Notes](inbox/notes.md)\n");

    await undoChange(nest, undo.id, byCli);

    expect(await text("fresh.md")).toBe("# Fresh\n");
    expect(await text("newdir/a.md")).toBe("# A\n");
    expect(await text("index (2).md")).toBe("# Another index\n");
    expect(await text("inbox/agenda.md")).toBe("# Agenda\n");
  });

  test("refuses to undo a Merge when an item it added changed since, changing nothing", async () => {
    const uploaded = await receiveUpload(
      nest,
      parseUploadPlan({ folder: ".", choices: { inbox: "merge" } }),
      uploadFiles({ "inbox/plan.md": "# New plan\n", "inbox/agenda.md": "# Agenda\n" }),
      { authority: "local-api" },
    );
    await writeFile(join(nest, "inbox/agenda.md"), "# Agenda, edited\n");

    const error = await refusal(undoChange(nest, changeIdOf(uploaded), byCli));

    expect(error.message).toBe(
      "Unable to undo: `inbox/agenda.md` has changed since the original command ran.",
    );
    expect(await text("inbox/plan.md")).toBe("# New plan\n");
    expect(await text("inbox/agenda.md")).toBe("# Agenda, edited\n");
  });

  test("refuses, changing nothing, when the moved item changed since", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    await writeFile(join(nest, "archive/plan.md"), "# Plan, edited\n");

    const error = await refusal(undoChange(nest, moved.id, byCli));

    expect(error.code).toBe("changed");
    expect(error.message).toBe(
      "Unable to undo: `archive/plan.md` has changed since the original command ran.",
    );
    expect(await text("archive/plan.md")).toBe("# Plan, edited\n");
    expect(exists("inbox/plan.md")).toBe(false);
    expect(existsSync(join(nest, UNDO_RECORDS_RELATIVE_DIR))).toBe(false);
    expect((await listUnfinishedUndos(nest)).undos).toEqual([]);
  });

  test("refuses, changing nothing, when a file whose links the move updated changed since", async () => {
    const moved = await transfer("move", "inbox/notes.md", "archive/meeting-notes.md");
    await writeFile(join(nest, "index.md"), "[Notes](archive/meeting-notes.md), edited\n");

    const error = await refusal(undoChange(nest, moved.id, byCli));

    expect(error.message).toBe(
      "Unable to undo: `index.md` has changed since the original command ran.",
    );
    expect(exists("archive/meeting-notes.md")).toBe(true);
  });

  test("keeps other files' hashes and refuses to undo a move if one hash is missing", async () => {
    await writeFile(join(nest, "inbox/todo.md"), "Read [the plan](plan.md).\n");
    const unreadable = join(nest, "inbox/todo.md");
    // Let the move update the link, then fail the read that records the file's hash.
    const updated = async (path: string) =>
      path === unreadable && (await readFile(path, "utf8")).includes("archive/plan.md");
    const fs = {
      ...nodeFileSystem,
      readBytes: async (path: string) => {
        if (await updated(path)) throw new Error("unreadable");
        return nodeFileSystem.readBytes(path);
      },
      async *readByteChunks(path: string) {
        if (await updated(path)) throw new Error("unreadable");
        yield* nodeFileSystem.readByteChunks(path);
      },
    };
    const plan = await planContentTransfer(
      "move",
      join(nest, "inbox"),
      "plan.md",
      nest,
      "archive/plan.md",
    );
    const approval = { confirmed: true as const, planId: plan.id, authority: "local-cli" as const };
    expect(await executeContentTransfer(plan, approval, { fs })).toMatchObject({
      status: "complete",
    });

    const audit = JSON.parse(
      await readFile(join(nest, ".nido/audit/transfers", `${plan.id}.json`), "utf8"),
    );
    const notes = createHash("sha256")
      .update(await readFile(join(nest, "inbox/notes.md")))
      .digest("hex");
    expect(audit.editedFiles).toEqual([
      { path: "inbox/notes.md", sha256: notes },
      { path: "inbox/todo.md", sha256: null },
    ]);
    const error = await refusal(undoChange(nest, plan.id, byCli));
    expect(error.message).toBe(
      "Unable to undo: Nido can't verify whether `inbox/todo.md` has changed since the original command ran.",
    );
    expect(await text("archive/plan.md")).toBe("# Plan\n");
    expect(exists("inbox/plan.md")).toBe(false);
  });

  test("refuses a transfer recorded before undo, and one finished after it stopped", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    const auditPath = join(nest, ".nido/audit/transfers", `${moved.id}.json`);
    const audit = JSON.parse(await readFile(auditPath, "utf8"));

    await writeFile(auditPath, JSON.stringify({ ...audit, recovered: true }));
    expect((await refusal(undoChange(nest, moved.id, byCli))).message).toBe(
      "Unable to undo: Nido recovered the change to `archive/plan.md` but can't tell whether it replaced anything.",
    );

    const { digest, editedFiles, replacedTrashEntryId, ...v2 } = audit;
    // The move updated the link to it in `inbox/notes.md`: that file's hash is in the record.
    expect([digest, editedFiles, replacedTrashEntryId]).toEqual([
      expect.any(String),
      [{ path: "inbox/notes.md", sha256: expect.any(String) }],
      null,
    ]);
    await writeFile(auditPath, JSON.stringify({ ...v2, schema: "nido.transfer-audit.v2" }));
    const tooOld = await refusal(undoChange(nest, moved.id, byCli));
    expect(tooOld.code).toBe("too-old");
    expect(await text("archive/plan.md")).toBe("# Plan\n");
  });

  test("moves a copy that replaced an item to the trash, then restores that item", async () => {
    const copied = await transfer("copy", "inbox/plan.md", "archive/notes.md", "replace");

    const undo = await undoChange(nest, copied.id, byCli);

    expect(undo.steps.map((step) => step.action)).toEqual(["trash", "restore"]);
    expect(await text("archive/notes.md")).toBe("old notes\n");
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
  });

  test("an undo that stopped partway is finished by recoverUndo, and can then be undone", async () => {
    const moved = await transfer("move", "inbox/notes.md", "archive/notes.md", "replace");
    const entryId = moved.replaced?.id ?? "";
    // As a crash leaves it: the move back ran, the restore didn't.
    const back = await transfer("move", "archive/notes.md", "inbox/notes.md");
    const sender = { kind: "browser", session: "a-session", browser: "Safari on iPhone" };
    const journal: UndoJournal = {
      schema: "nido.undo-transaction.v1",
      id: "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f72",
      authority: "local-api",
      sender,
      undoes: moved.id,
      startedAt: new Date().toISOString(),
      actions: [
        { action: "move", from: "archive/notes.md", to: "inbox/notes.md" },
        { action: "restore", entryId, path: "archive/notes.md" },
      ],
      done: [{ action: "move", id: back.id, from: "archive/notes.md", to: "inbox/notes.md" }],
      pendingTransferId: null,
      nests: null,
      runner: null,
    };
    await mkdir(join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR), { recursive: true });
    await writeFile(
      join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR, `${journal.id}.json`),
      JSON.stringify(journal),
    );
    expect((await listUnfinishedUndos(nest)).undos).toEqual([
      {
        id: journal.id,
        undoes: moved.id,
        startedAt: journal.startedAt,
        done: 1,
        total: 2,
        running: false,
      },
    ]);
    expect((await refusal(undoChange(nest, journal.id, byCli))).code).toBe("unfinished");

    // Concurrent recoveries must finish the undo only once.
    const ended = await Promise.allSettled([
      recoverUndo(nest, journal.id, byCli),
      recoverUndo(nest, journal.id, byCli),
    ]);

    const results = ended.flatMap((end) => (end.status === "fulfilled" ? (end.value ?? []) : []));
    expect(results).toHaveLength(1);
    expect(results[0]?.steps.map((step) => step.action)).toEqual(["move", "restore"]);
    expect(await text("archive/notes.md")).toBe("old notes\n");
    expect((await listUnfinishedUndos(nest)).undos).toEqual([]);
    expect(await recoverUndo(nest, journal.id, byCli)).toBeNull();
    const saved = async (path: string) => JSON.parse(await text(path));
    expect(await saved(`${UNDO_RECORDS_RELATIVE_DIR}/${journal.id}.json`)).toMatchObject({
      authority: "local-api",
      sender,
      recovered: true,
    });
    expect(await saved(`.nido/audit/restores/${results[0]?.steps[1]?.id}.json`)).toMatchObject({
      authority: "local-cli",
      sender: null,
    });

    await undoChange(nest, journal.id, byCli);

    expect(exists("inbox/notes.md")).toBe(false);
    expect(await text("archive/notes.md")).toContain("# Notes");
  });

  test("recovery finishes an undo's move that stopped, and the undo can then be redone", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    // The undo's move back stops after copying, while removing what it moved.
    const plan = await planContentTransfer(
      "move",
      join(nest, "archive"),
      "plan.md",
      nest,
      "inbox/plan.md",
    );
    const stopped = await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-cli" },
      {
        fs: {
          ...nodeFileSystem,
          async removeFile(path: string) {
            if (path.endsWith("plan.md")) throw new Error("simulated stop");
            await nodeFileSystem.removeFile(path);
          },
        },
      },
    );
    expect(stopped).toMatchObject({ status: "interrupted", recovery: "required" });
    // Older undo journals omitted `sender`.
    const journal: Omit<UndoJournal, "sender"> = {
      schema: "nido.undo-transaction.v1",
      id: "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f73",
      authority: "local-cli",
      undoes: moved.id,
      startedAt: new Date().toISOString(),
      actions: [{ action: "move", from: "archive/plan.md", to: "inbox/plan.md" }],
      done: [],
      pendingTransferId: plan.id,
      nests: null,
      runner: null,
    };
    await mkdir(join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR), { recursive: true });
    await writeFile(
      join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR, `${journal.id}.json`),
      JSON.stringify(journal),
    );

    const recovered = await recoverUndo(nest, journal.id, byCli);

    expect(recovered?.steps).toEqual([
      { action: "move", id: plan.id, from: "archive/plan.md", to: "inbox/plan.md" },
    ]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    expect(exists("archive/plan.md")).toBe(false);

    // Its move never replaced anything, so recovery finishing it doesn't stop the redo.
    await undoChange(nest, journal.id, byCli);

    expect(await text("archive/plan.md")).toBe("# Plan\n");
    expect(exists("inbox/plan.md")).toBe(false);
  });

  test("refuses an undo whose change was already undone", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    await undoChange(nest, moved.id, byCli);

    const error = await refusal(undoChange(nest, moved.id, byCli));

    expect(error.code).toBe("changed");
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
  });

  test("refuses to restore an item that's no longer in the trash", async () => {
    const entry = await moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);
    await restoreFromTrash(nest, entry.id, byCli);

    const error = await refusal(undoChange(nest, entry.id, byCli));

    expect(error.code).toBe("not-in-trash");
    expect(error.message).toBe("Unable to undo: `inbox/plan.md` is no longer in the trash.");
  });

  test("refuses when the place to move back to is taken, changing nothing", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    await writeFile(join(nest, "inbox/plan.md"), "another plan\n");

    const error = await refusal(undoChange(nest, moved.id, byCli));

    expect(error.code).toBe("refused");
    expect(error.message).toBe("Unable to undo: “plan.md” already exists in `inbox`.");
    expect(error.reason).toBe("name-taken");
    expect(await text("archive/plan.md")).toBe("# Plan\n");
    expect(await text("inbox/plan.md")).toBe("another plan\n");
  });

  test("reports the missing original folder and leaves the moved file in place", async () => {
    await mkdir(join(nest, "drafts"));
    await writeFile(join(nest, "drafts/idea.md"), "an idea\n");
    const moved = await transfer("move", "drafts/idea.md", "archive/idea.md");
    await rm(join(nest, "drafts"), { recursive: true });

    const error = await refusal(undoChange(nest, moved.id, byCli));

    expect(error.code).toBe("refused");
    expect(error.reason).toBe("folder-missing");
    expect(await text("archive/idea.md")).toBe("an idea\n");
  });

  test("reports an item as gone only after it leaves both the Nest and the trash", async () => {
    await refreshNestCatalog(nest);
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    await saveItemIdentityRecord(nest, {
      schema: "nido.item-identity.v1",
      id: createId(),
      kind: "file",
      path: "archive/plan.md",
      status: "active",
    });
    const trashed = await moveToTrash(nest, join(nest, "archive/plan.md"), byCli);
    const inTrash = await refusal(undoChange(nest, moved.id, byCli));
    expect([inTrash.code, inTrash.reason]).toEqual(["changed", null]);

    await restoreFromTrash(nest, trashed.id, byCli);
    await rm(join(nest, "archive/plan.md"));
    const gone = await refusal(undoChange(nest, moved.id, byCli));
    expect([gone.code, gone.reason]).toEqual(["changed", "item-gone"]);
  });

  test("treats a file moved outside the app as changed when its ID is unknown", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    await rename(join(nest, "archive/plan.md"), join(nest, "plan-moved.md"));
    const elsewhere = await refusal(undoChange(nest, moved.id, byCli));
    expect([elsewhere.code, elsewhere.reason]).toEqual(["changed", null]);
  });

  test("reports restore or permanent deletion only when the trash record confirms it", async () => {
    const trash = () => moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);
    const reasonFor = async (id: string) => (await refusal(undoChange(nest, id, byCli))).reason;

    const restored = await trash();
    await restoreFromTrash(nest, restored.id, byCli);
    expect(await reasonFor(restored.id)).toBe("restored");

    const lost = await trash();
    await rm(join(nest, ".nido/trash", lost.id), { recursive: true });
    expect(await reasonFor(lost.id)).toBeNull();

    await writeFile(join(nest, "inbox/plan.md"), "# Plan\n");
    const deleted = await trash();
    await deleteTrashEntry(nest, deleted.id, { ...byCli, confirmed: true });
    expect(await reasonFor(deleted.id)).toBe("deleted");
  });

  test("reports a name conflict when another file takes the trashed item’s place", async () => {
    const { id } = await moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);
    await writeFile(join(nest, "inbox/plan.md"), "another plan\n");
    const error = await refusal(undoChange(nest, id, byCli));
    expect([error.code, error.reason]).toEqual(["refused", "name-taken"]);
  });

  test("distinguishes a completed undo, a leftover journal, and an unknown ID", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    const id = createId();
    expect(await readUndoEnd(nest, id)).toBeNull();
    const journal: UndoJournal = {
      schema: "nido.undo-transaction.v1",
      id,
      authority: "local-api",
      sender: null,
      undoes: moved.id,
      startedAt: new Date().toISOString(),
      actions: [{ action: "move", from: "archive/plan.md", to: "inbox/plan.md" }],
      done: [],
      pendingTransferId: null,
      nests: null,
      runner: null,
    };
    const folder = join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, `${id}.json`), JSON.stringify(journal));
    expect(await readUndoEnd(nest, id)).toEqual({ stopped: { id, undid: moved.id, steps: [] } });
    await rm(join(folder, `${id}.json`));

    const complete = await undoChange(nest, moved.id, { ...byCli, id });
    expect(await readUndoEnd(nest, id)).toEqual({ complete });
  });

  describe("Item locations after an interrupted undo", () => {
    const inNest = (path: string) => ({ in: "nest" as const, path });

    async function leaveJournal(changeId: string, rest: Partial<UndoJournal>) {
      const id = createId();
      const journal: UndoJournal = {
        schema: "nido.undo-transaction.v1",
        id,
        authority: "local-api",
        sender: null,
        undoes: changeId,
        startedAt: new Date().toISOString(),
        actions: [{ action: "move", from: "archive/plan.md", to: "inbox/plan.md" }],
        done: [],
        pendingTransferId: null,
        nests: null,
        runner: null,
        ...rest,
      };
      const folder = join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, `${id}.json`), JSON.stringify(journal));
      return id;
    }

    /**
     * Fail the move back at the operation supplied in `broken` and leave the files and transfer
     * record in place for inspection.
     */
    async function stopMoveBack(
      broken: Pick<Partial<TransferFileSystem>, "copyFileExclusive" | "removeFile">,
    ) {
      const folder = join(nest, "archive");
      const plan = await planContentTransfer("move", folder, "plan.md", nest, "inbox/plan.md");
      const stopped = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-cli" },
        { fs: { ...nodeFileSystem, ...broken } },
      );
      expect(stopped).toMatchObject({ status: "interrupted", recovery: "required" });
      return plan.id;
    }

    test("reports the original as complete and the unfinished copy at the destination", async () => {
      const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
      const pendingTransferId = await stopMoveBack({
        async copyFileExclusive(_from: string, to: string) {
          await writeFile(to, "half");
          throw new Error("simulated stop");
        },
      });
      const id = await leaveJournal(moved.id, { pendingTransferId });
      expect(await readUndoPlaces(nest, id, moved.id)).toEqual({
        item: inNest("archive/plan.md"),
        leftover: "inbox/plan.md",
      });
    });

    test("reports the verified copy at the destination when removing the original fails", async () => {
      const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
      const pendingTransferId = await stopMoveBack({
        async removeFile(path: string) {
          if (path.endsWith("plan.md")) throw new Error("simulated stop");
          await nodeFileSystem.removeFile(path);
        },
      });
      const id = await leaveJournal(moved.id, { pendingTransferId });
      expect(await readUndoPlaces(nest, id, moved.id)).toEqual({
        item: inNest("inbox/plan.md"),
        leftover: "archive/plan.md",
      });
    });

    test("finds the moved item back in its folder and the replaced item still in the trash", async () => {
      const moved = await transfer("move", "inbox/notes.md", "archive/notes.md", "replace");
      const back = await transfer("move", "archive/notes.md", "inbox/notes.md");
      const move = { action: "move" as const, from: "archive/notes.md", to: "inbox/notes.md" };
      const entryId = moved.replaced?.id ?? "";
      const id = await leaveJournal(moved.id, {
        actions: [move, { action: "restore", entryId, path: "archive/notes.md" }],
        done: [{ ...move, id: back.id }],
      });
      expect(await readUndoPlaces(nest, id, moved.id)).toEqual({
        item: inNest("inbox/notes.md"),
        replaced: { in: "trash" },
      });
    });

    test("finds the other item in the trash after a stopped Redo of a move with Replace, even when neither item has an ID", async () => {
      const moved = await transfer("move", "inbox/notes.md", "archive/notes.md", "replace");
      const undone = await undoChange(nest, moved.id, byCli);
      const entry = await moveToTrash(nest, join(nest, "archive/notes.md"), byCli);
      const id = await leaveJournal(undone.id, {
        actions: [
          { action: "trash", path: "archive/notes.md" },
          { action: "move", from: "inbox/notes.md", to: "archive/notes.md" },
        ],
        done: [{ action: "trash", id: entry.id, path: "archive/notes.md" }],
      });
      expect(await readUndoPlaces(nest, id, undone.id)).toEqual({
        item: inNest("inbox/notes.md"),
        replaced: { in: "trash" },
      });
    });

    test("finds both items in the trash after a stopped Undo of a restore with Replace, even when neither item has an ID", async () => {
      const first = await moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);
      await writeFile(join(nest, "inbox/plan.md"), "another plan");
      const other = await moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);
      const id = await leaveJournal(first.id, {
        actions: [
          { action: "trash", path: "inbox/plan.md" },
          { action: "restore", entryId: other.id, path: "inbox/plan.md" },
        ],
        done: [{ action: "trash", id: first.id, path: "inbox/plan.md" }],
      });
      expect(await readUndoPlaces(nest, id, first.id)).toEqual({
        item: { in: "trash" },
        replaced: { in: "trash" },
      });
    });

    test("finds the item in the trash before the restore and at its original path afterward", async () => {
      const entry = await moveToTrash(nest, join(nest, "inbox/plan.md"), byCli);
      const actions: UndoJournal["actions"] = [
        { action: "restore", entryId: entry.id, path: "inbox/plan.md" },
      ];
      const id = await leaveJournal(entry.id, { actions });
      expect(await readUndoPlaces(nest, id, entry.id)).toEqual({ item: { in: "trash" } });
      await restoreFromTrash(nest, entry.id, byCli);
      expect(await readUndoPlaces(nest, id, entry.id)).toEqual({ item: inNest("inbox/plan.md") });
    });

    test("leaves the location unknown after an untracked move and finds a tracked item in the trash", async () => {
      const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
      const id = createId();
      expect(await readUndoPlaces(nest, id, moved.id)).toEqual({ item: inNest("archive/plan.md") });
      await rename(join(nest, "archive/plan.md"), join(nest, "elsewhere.md"));
      expect(await readUndoPlaces(nest, id, moved.id)).toEqual({ item: null });

      await rename(join(nest, "elsewhere.md"), join(nest, "archive/plan.md"));
      await saveItemIdentityRecord(nest, {
        schema: "nido.item-identity.v1",
        id: createId(),
        kind: "file",
        path: "archive/plan.md",
        status: "active",
      });
      await moveToTrash(nest, join(nest, "archive/plan.md"), byCli);
      expect(await readUndoPlaces(nest, id, moved.id)).toEqual({ item: { in: "trash" } });
    });
  });

  test("uses the supplied undo ID and requests a wait for all uploads on undo and redo after Replace", async () => {
    const moved = await transfer("move", "inbox/notes.md", "archive/notes.md", "replace");
    // Both undo and redo take two steps, so `undefined` makes each wait for all uploads.
    const allUploads = { paths: undefined, other: null };
    expect(await readPathsUndoChanges(nest, moved.id)).toEqual(allUploads);
    const id = createId();
    expect(await readPathsUndoChanges(nest, id)).toBeNull();

    expect((await undoChange(nest, moved.id, { ...byCli, id })).id).toBe(id);

    // Redo sends the restored item to trash before moving the other item back to the destination.
    expect(await readPathsUndoChanges(nest, id)).toEqual(allUploads);
  });

  test("lists both paths for undo and redo after a move without Replace", async () => {
    const moved = await transfer("move", "inbox/notes.md", "archive/meeting.md");
    expect(await readPathsUndoChanges(nest, moved.id)).toEqual({
      paths: ["archive/meeting.md", "inbox/notes.md"],
      other: null,
    });
    const { id } = await undoChange(nest, moved.id, byCli);
    expect(await readPathsUndoChanges(nest, id)).toEqual({
      paths: ["inbox/notes.md", "archive/meeting.md"],
      other: null,
    });
  });

  test("records the move ID before execution so recovery can start a pending move", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    const id = createId();
    let journal: UndoJournal | null = null;
    let moveId = "";
    await undoChange(nest, moved.id, {
      ...byCli,
      id,
      onMove: (transferId) => {
        moveId = transferId;
        journal = JSON.parse(
          readFileSync(join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR, `${id}.json`), "utf8"),
        );
      },
    });
    expect(journal).toMatchObject({ pendingTransferId: moveId, done: [] });

    // Simulate a crash after saving the move ID but before the move writes its first record.
    await transfer("move", "inbox/plan.md", "archive/plan.md");
    await writeFile(
      join(nest, UNDO_TRANSACTIONS_RELATIVE_DIR, `${id}.json`),
      JSON.stringify(Object.assign({}, journal, { pendingTransferId: createId() })),
    );
    const recovered = await recoverUndo(nest, id, byCli);
    expect(recovered?.steps.map((step) => step.action)).toEqual(["move"]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
  });

  test("finishes the undo after the process dies during a move", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/notes.md", "replace");
    const id = createId();
    const script = `
      const { readFileSync } = await import("node:fs");
      const { undoChange } = await import(${JSON.stringify(import.meta.resolve("./undo.js"))});
      const [nest, changeId, id] = process.argv.slice(1);
      const isCopied = () => {
        try {
          return readFileSync(nest + "/inbox/plan.md", "utf8") === "# Plan\\n";
        } catch {
          return false;
        }
      };
      const dieOnceCopied = () => {
        if (isCopied()) process.kill(process.pid, "SIGKILL");
        setImmediate(dieOnceCopied);
      };
      await undoChange(nest, changeId, { authority: "local-api", id, onMove: dieOnceCopied });
    `;
    const child = Bun.spawn([process.execPath, "-e", script, nest, moved.id, id], {
      stderr: "inherit",
    });
    expect(await child.exited).not.toBe(0);
    expect((await listUnfinishedUndos(nest)).undos.map((undo) => undo.id)).toEqual([id]);
    const journal = UndoJournalSchema.parse(
      JSON.parse(await text(`${UNDO_TRANSACTIONS_RELATIVE_DIR}/${id}.json`)),
    );
    expect(journal.runner?.pid).toBe(child.pid);
    expect(await isChangeRunning(journal)).toBe(false);

    const recovered = await recoverUndo(nest, id, byCli);

    expect(recovered?.steps.map((step) => step.action)).toEqual(["move", "restore"]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    expect(await text("archive/notes.md")).toBe("old notes\n");
  });

  test("refuses other undos of a change while one is unfinished, then recovers it", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    await writeFile(join(nest, "inbox/other.txt"), "other\n");
    const other = await transfer("move", "inbox/other.txt", "archive/other.txt");
    /** Remove the copy after the crash so a retry would find the destination free. */
    const stoppedUndo = async (changeId: string, copy: string) => {
      const id = createId();
      const script = `
        const { undoChange } = await import(${JSON.stringify(import.meta.resolve("./undo.js"))});
        const { nodeFileSystem } = await import(${JSON.stringify(import.meta.resolve("../../filesystem/filesystem.js"))});
        const [nest, changeId, id, copy] = process.argv.slice(1);
        const run = nodeFileSystem.copyFileExclusive;
        nodeFileSystem.copyFileExclusive = async (from, to) => {
          await run.call(nodeFileSystem, from, to);
          if (to.endsWith(copy)) {
            process.kill(process.pid, "SIGKILL");
            await new Promise(() => {});
          }
        };
        await undoChange(nest, changeId, { authority: "local-cli", id });
      `;
      const child = Bun.spawn(
        [process.execPath, "-e", script, nest, changeId, id, normalize(copy)],
        {
          stderr: "inherit",
        },
      );
      expect(await child.exited).not.toBe(0);
      expect(await text(copy)).toBe("# Plan\n");
      await rm(join(nest, copy));
      return id;
    };
    const expectRefused = async (changeId: string, id: string) => {
      const error = await refusal(undoChange(nest, changeId, byCli));
      expect([error.code, error.message]).toEqual([
        "unfinished",
        "An earlier undo was interrupted.",
      ]);
      expect(error).toMatchObject({ undoId: id, nestRoot: nest, isDamaged: false });
    };

    const undoId = await stoppedUndo(moved.id, "inbox/plan.md");
    await expectRefused(moved.id, undoId);
    expect(await text("archive/plan.md")).toBe("# Plan\n");
    // The journal identifies the blocked change, so we can still undo the other move.
    await undoChange(nest, other.id, byCli);
    await recoverUndo(nest, undoId, byCli);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    expect(exists("archive/plan.md")).toBe(false);

    const redoId = await stoppedUndo(undoId, "archive/plan.md");
    await expectRefused(undoId, redoId);
    await expectRefused(moved.id, redoId);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    await recoverUndo(nest, redoId, byCli);
    expect(await text("archive/plan.md")).toBe("# Plan\n");
    expect(exists("inbox/plan.md")).toBe(false);
  }, 60_000);

  test("keeps the journal and reports an incomplete undo if the move fails with a transaction on disk", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    const id = createId();
    let moveId = "";
    const error = await refusal(
      undoChange(nest, moved.id, {
        ...byCli,
        id,
        onMove: (transferId) => {
          moveId = transferId;
          // Create the transaction file first so the move fails when it tries to create the same
          // file.
          const path = join(nest, transactionRelativePath(transferId));
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, "{}");
        },
      }),
    );
    expect(error.code).toBe("incomplete");
    expect(error.partial).toEqual({ id, undid: moved.id, steps: [] });
    expect((await listUnfinishedUndos(nest)).undos.map((undo) => undo.id)).toEqual([id]);
    const journal = JSON.parse(await text(`${UNDO_TRANSACTIONS_RELATIVE_DIR}/${id}.json`));
    expect(journal.pendingTransferId).toBe(moveId);
  });

  test("reports every completed step if saving fails and writes the undo record during recovery", async () => {
    const moved = await transfer("move", "inbox/plan.md", "archive/plan.md");
    await writeFile(join(nest, UNDO_RECORDS_RELATIVE_DIR), "");

    const error = await refusal(undoChange(nest, moved.id, byCli));

    expect(error.code).toBe("incomplete");
    expect(error.partial?.steps.map((step) => step.action)).toEqual(["move"]);
    expect(await text("inbox/plan.md")).toBe("# Plan\n");
    await rm(join(nest, UNDO_RECORDS_RELATIVE_DIR));
    const id = error.partial?.id ?? "";
    expect((await recoverUndo(nest, id, byCli))?.steps).toEqual(error.partial!.steps);
    expect((await listUnfinishedUndos(nest)).undos).toEqual([]);
  });

  test.each([
    ["", false],
    [", even if the move was recovered first", true],
  ])(
    "keeps the new title when recovery ends an undo of a rename without moving the folder%s",
    async (_, isMoveFirst) => {
      const page = "---\nid: 019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f75\nkind: page\ntitle: Trip\n---\n";
      await mkdir(join(nest, "trip"));
      await writeFile(join(nest, "trip/page.md"), page);
      await writeFile(join(nest, "trip/a.txt"), "a\n");
      await refreshNestCatalog(nest);
      const renamed = await renamePage(nest, "trip", "Journey", { ...byCli });
      const id = createId();
      const script = `
      const { undoChange } = await import(${JSON.stringify(import.meta.resolve("./undo.js"))});
      const { nodeFileSystem } = await import(${JSON.stringify(import.meta.resolve("../../filesystem/filesystem.js"))});
      const [nest, changeId, id] = process.argv.slice(1);
      const run = nodeFileSystem.copyFileExclusive;
      nodeFileSystem.copyFileExclusive = async (from, to) => {
        await run.call(nodeFileSystem, from, to);
        if (to.endsWith("a.txt")) {
          process.kill(process.pid, "SIGKILL");
          await new Promise(() => {});
        }
      };
      await undoChange(nest, changeId, { authority: "local-cli", id });
    `;
      const child = Bun.spawn([process.execPath, "-e", script, nest, renamed.changeId, id], {
        stderr: "inherit",
      });
      expect(await child.exited).not.toBe(0);
      expect(await text("journey/page.md")).toContain("title: Trip");
      await writeFile(join(nest, "journey/a.txt"), "edited\n");
      if (isMoveFirst) {
        const [stopped] = (await listUnfinishedTransfers(nest)).transfers;
        expect(await recoverContentTransfer(nest, stopped!.id)).toMatchObject({
          recovery: "rolled-back",
          keptPaths: ["trip/a.txt"],
        });
        // Neither folder has the whole item now.
        expect(await readUndoPlaces(nest, id, renamed.changeId)).toEqual({ item: null });
      }

      const error = await refusal(recoverUndo(nest, id, byCli));

      expect(error).toMatchObject({ code: "refused", keptPaths: ["trip/a.txt"] });
      expect(await text("journey/page.md")).toContain("title: Journey");
      expect(await listUnfinishedUndos(nest)).toEqual({ undos: [], unreadable: [] });

      await rm(join(nest, "trip"), { recursive: true });
      await writeFile(join(nest, "journey/a.txt"), "a\n");
      await undoChange(nest, renamed.changeId, byCli);
      expect(await text("trip/page.md")).toContain("title: Trip");
      expect(await text("trip/a.txt")).toBe("a\n");
    },
    60_000,
  );

  test("leaves the page untouched when the original folder name is taken", async () => {
    const page = "---\nid: 019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f74\nkind: page\ntitle: Trip\n---\n";
    await mkdir(join(nest, "trip"));
    await writeFile(join(nest, "trip/page.md"), page);
    const saved = await renamePage(nest, "trip", "Journey", { ...byCli });
    expect(saved).toMatchObject({ path: "journey", moved: true });
    await mkdir(join(nest, "trip"));
    const before = await stat(join(nest, "journey/page.md"));

    const error = await refusal(undoChange(nest, saved.changeId, byCli));

    expect(error.code).toBe("refused");
    expect((await stat(join(nest, "journey/page.md"))).mtimeMs).toBe(before.mtimeMs);
    expect((await readdir(join(nest, ".nido/audit/retitles"))).length).toBe(1);
  });

  test("refuses a delete, and an ID no change has", async () => {
    const DELETE_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70";
    await deleteItem(nest, join(nest, "inbox/plan.md"), {
      confirmed: true,
      authority: "local-cli",
      idFactory: () => DELETE_ID,
    });

    const deleted = await refusal(undoChange(nest, DELETE_ID, byCli));
    expect(deleted.code).toBe("deleted");
    expect(await readPathsUndoChanges(nest, DELETE_ID)).toEqual({ paths: [], other: null });
    expect(deleted.message).toBe(
      "Unable to undo: `inbox/plan.md` was deleted for good, so there's nothing to bring back.",
    );

    const unknown = await refusal(undoChange(nest, "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f71", byCli));
    expect(unknown.code).toBe("not-found");
    const notAnId = await refusal(undoChange(nest, "../../etc/passwd", byCli));
    expect(notAnId.message).toBe(
      "Unable to undo `../../etc/passwd`: no change in this Nest has this ID.",
    );
    expect(await readdir(join(nest, ".nido"))).not.toContain("undos");
  });
});

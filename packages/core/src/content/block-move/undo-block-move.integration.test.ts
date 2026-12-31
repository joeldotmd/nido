import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as catalogState from "../catalog-state.js";
import { refreshNestCatalog } from "../catalog.js";
import type { BlockRun, MoveBlocksAnswer } from "../content-contract.js";
import * as idMap from "../id-map.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { textRevision } from "../page-edit/text-revision.js";
import { renamePage } from "../page-rename.js";
import { moveToTrash } from "../trash.js";
import { listUnfinishedUndos, recoverUndo, undoChange } from "../undo/undo.js";
import { deleteExpiredBlockMoveTexts } from "./block-move-texts.js";
import { moveBlocksToPage, type MoveBlocksOptions } from "./move-blocks.js";
import { moveBlocksToFolder } from "./move-to-folder.js";

const options: MoveBlocksOptions = { parser: mdastParser, nestId: "n", authority: "local-api" };

let nest: string;

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-undo-block-move-"));
  await mkdir(join(nest, ".nido"));
  await mkdir(join(nest, "tasks"));
});
afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const at = (path: string) => join(nest, ...path.split("/"));
const read = (path: string) => readFile(at(path), "utf8");
async function write(path: string, text: string) {
  await mkdir(dirname(at(path)), { recursive: true });
  await writeFile(at(path), text);
}

const top = (from: number, to = from + 1): BlockRun => ({ parent: null, from, to });

/** Move the selected blocks from `trip` and return the change ID. */
async function moved(blocks: BlockRun, to: { target: string } | { folder: string }) {
  const leaving = {
    path: "trip",
    revision: textRevision(await read("trip/page.md"), false),
    blocks,
  };
  const answer: MoveBlocksAnswer =
    "target" in to
      ? await moveBlocksToPage(nest, { ...leaving, ...to }, options)
      : await moveBlocksToFolder(nest, { ...leaving, ...to, newPages: "one" }, options);
  if (answer.status !== "moved" || answer.changeId === null) throw new Error(answer.status);
  return answer.changeId;
}

const undo = (id: string) => undoChange(nest, id, { authority: "local-api" });

describe("undoing a move to another page", () => {
  const trip = "One [m]\n\n# *Plan*\n\n- a\n- b\n\nEnd\n\n[m]: https://m.example\n";
  const lisbon = "Hello\n\n- x\n";
  const notes = "See [plan](trip#plan)\n";
  beforeEach(async () => {
    await write("trip/page.md", trip);
    await write("lisbon/page.md", lisbon);
    await write("notes.md", notes);
  });

  test("restores all three pages exactly and reapplies the move on redo", async () => {
    const id = await moved(top(0, 2), { target: "lisbon" });
    const after = [await read("trip/page.md"), await read("lisbon/page.md")];
    expect(await read("notes.md")).toBe("See [plan](lisbon#plan)\n");

    const undone = await undo(id);
    expect(undone.steps).toEqual([
      { action: "move-blocks", id: expect.any(String), path: "trip", blocks: "restored", kept: [] },
    ]);
    expect(await read("trip/page.md")).toBe(trip);
    expect(await read("lisbon/page.md")).toBe(lisbon);
    expect(await read("notes.md")).toBe(notes);

    await undo(undone.id);
    expect([await read("trip/page.md"), await read("lisbon/page.md")]).toEqual(after);
    expect(await read("notes.md")).toBe("See [plan](lisbon#plan)\n");
  });

  test("preserves unrelated edits made to both pages after the move", async () => {
    const id = await moved({ parent: "b2", from: 0, to: 1 }, { target: "lisbon" });
    await write("trip/page.md", (await read("trip/page.md")).replace("End", "End, and rest"));
    await write("lisbon/page.md", `New first\n\n${await read("lisbon/page.md")}`);
    expect((await undo(id)).steps).toMatchObject([{ kept: [] }]);
    expect(await read("trip/page.md")).toBe(trip.replace("End", "End, and rest"));
    expect(await read("lisbon/page.md")).toBe(`New first\n\n${lisbon}`);
  });

  test("restores the original blocks and keeps the edited copy in the destination", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const edited = (await read("lisbon/page.md")).replace("*Plan*", "*Plans*");
    await write("lisbon/page.md", edited);
    expect((await undo(id)).steps).toMatchObject([{ path: "trip", kept: ["lisbon"] }]);
    expect(await read("trip/page.md")).toBe(trip);
    expect(await read("lisbon/page.md")).toBe(edited);
  });

  test("leaves both pages unchanged when the source can no longer accept the blocks", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const after = await read("lisbon/page.md");
    await write("trip/page.md", "All new\n");
    await expect(undo(id)).rejects.toThrow("has changed");
    expect(await read("trip/page.md")).toBe("All new\n");
    expect(await read("lisbon/page.md")).toBe(after);
  });

  test("keeps Windows line breaks and a byte order mark", async () => {
    const windows = "One\r\n\r\nTwo\r\nmore\r\n\r\nEnd\r\n";
    await write("trip/page.md", windows);
    await write("lisbon/page.md", "\uFEFFPlan\r\n");
    await undo(await moved(top(1), { target: "lisbon" }));
    expect(await read("trip/page.md")).toBe(windows);
    expect(await read("lisbon/page.md")).toBe("\uFEFFPlan\r\n");
  });
});

describe("undoing a move that was undone or taken back already", () => {
  const three = "One\n\nTwo\n\nThree\n";
  beforeEach(async () => {
    await write("trip/page.md", three);
    await write("lisbon/page.md", "Hello\n");
  });

  test("refuses the same move a second time, and allows it again after a redo", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const undone = await undo(id);
    await expect(undo(id)).rejects.toThrow("already undone");
    expect(await read("trip/page.md")).toBe(three);
    await undo(undone.id);
    await expect(undo(undone.id)).rejects.toThrow("already undone");
    expect(await read("trip/page.md")).toBe("One\n\nThree\n");
    await undo(id);
    expect(await read("trip/page.md")).toBe(three);
    expect(await read("lisbon/page.md")).toBe("Hello\n");
  });

  test("runs once when the same move is undone twice at the same time", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const ended = await Promise.allSettled([undo(id), undo(id)]);
    expect(ended.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const failed = ended.find((result) => result.status === "rejected");
    expect(failed?.reason).toMatchObject({ message: expect.stringContaining("already undone") });
    expect(await read("trip/page.md")).toBe(three);
    expect(await read("lisbon/page.md")).toBe("Hello\n");
  });

  test("refuses a second time when the other page kept its edited copy", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    await write("lisbon/page.md", "Hello\n\nTwo, edited\n");
    expect((await undo(id)).steps).toMatchObject([{ kept: ["lisbon"] }]);
    await expect(undo(id)).rejects.toThrow("already undone");
    expect(await read("trip/page.md")).toBe(three);
  });

  test("refuses when the blocks were moved back by hand", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    await write("trip/page.md", "One\n\nThree\n\nTwo\n");
    await write("lisbon/page.md", "Hello, all\n");
    await expect(undo(id)).rejects.toThrow("`trip` has changed");
    expect(await read("trip/page.md")).toBe("One\n\nThree\n\nTwo\n");
  });

  test("refuses when the other page isn't there any more", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    await rename(at("lisbon"), at("porto"));
    await expect(undo(id)).rejects.toThrow("`lisbon` has changed");
    expect(await read("trip/page.md")).toBe("One\n\nThree\n");
  });
});

describe("an undo that stops partway", () => {
  const undos = ".nido/transactions/undos";
  beforeEach(async () => {
    await write("trip/page.md", "One\n\nTwo\n\nThree\n");
    await write("lisbon/page.md", "Hello\n");
  });

  /** Undoes the move with a clock that breaks when the record is written, after both pages. */
  async function stopped(id: string) {
    let reads = 0;
    const now = () => {
      reads += 1;
      if (reads === 3) throw new Error("No clock");
      return new Date();
    };
    const error = await undoChange(nest, id, { authority: "local-api", now }).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toMatchObject({ code: "incomplete" });
    const [unfinished] = (await listUnfinishedUndos(nest)).undos;
    return unfinished!.id;
  }
  const recover = (id: string) => recoverUndo(nest, id, { authority: "local-api" });

  test("is finished without putting the blocks back twice", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const undone = await stopped(id);
    await expect(undo(id)).rejects.toThrow("An earlier undo was interrupted.");
    expect((await recover(undone))?.steps).toMatchObject([{ path: "trip", kept: [] }]);
    expect(await read("trip/page.md")).toBe("One\n\nTwo\n\nThree\n");
    expect(await read("lisbon/page.md")).toBe("Hello\n");
    expect(await readdir(at(undos))).toEqual([]);
    await undo(undone);
    expect(await read("trip/page.md")).toBe("One\n\nThree\n");
    expect(await read("lisbon/page.md")).toBe("Hello\n\nTwo\n");
  });

  test("loses no block if its journal is deleted after only the first page was written", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const left = await read("lisbon/page.md");
    const undone = await stopped(id);
    await write("lisbon/page.md", left);
    await rm(at(`${undos}/${undone}.json`));
    await expect(undo(id)).rejects.toThrow("`trip` has changed");
    expect(await read("trip/page.md")).toBe("One\n\nTwo\n\nThree\n");
    expect(await read("lisbon/page.md")).toBe(left);
  });

  test("goes on when only the first page was written", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const left = await read("lisbon/page.md");
    const undone = await stopped(id);
    await write("lisbon/page.md", left);
    expect((await recover(undone))?.steps).toMatchObject([{ kept: [] }]);
    expect(await read("trip/page.md")).toBe("One\n\nTwo\n\nThree\n");
    expect(await read("lisbon/page.md")).toBe("Hello\n");
  });

  test("takes nothing out of the other page if the first one was edited meanwhile", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const left = await read("lisbon/page.md");
    const undone = await stopped(id);
    await write("lisbon/page.md", left);
    await write("trip/page.md", "Edited\n");
    expect((await recover(undone))?.steps).toMatchObject([
      { blocks: "unconfirmed", kept: ["lisbon"] },
    ]);
    expect(await read("trip/page.md")).toBe("Edited\n");
    expect(await read("lisbon/page.md")).toBe(left);
    await expect(undo(undone)).rejects.toThrow("`trip` has changed");
  });

  test("leaves links on the destination when the blocks stay there", async () => {
    await write("trip/page.md", "One\n\n# Plan\n\nThree\n");
    await write("notes.md", "See [plan](trip#plan)\n");
    const id = await moved(top(1), { target: "lisbon" });
    const [left, linked] = [await read("lisbon/page.md"), await read("notes.md")];
    expect(linked).toContain("lisbon#plan");
    const undone = await stopped(id);
    await write("lisbon/page.md", left);
    await write("notes.md", linked);
    await write("trip/page.md", "Edited\n");
    await recover(undone);
    expect(await read("notes.md")).toBe(linked);
  });

  test("keeps a new page out of the trash if the source was edited meanwhile", async () => {
    const id = await moved(top(1), { folder: "tasks" });
    const page = await read("tasks/two/page.md");
    const undone = await stopped(id);
    await write("trip/page.md", "Edited\n");
    expect((await recover(undone))?.steps).toMatchObject([
      { action: "move-blocks", path: "trip", blocks: "unconfirmed", kept: ["tasks/two"] },
    ]);
    expect(await read("trip/page.md")).toBe("Edited\n");
    expect(await read("tasks/two/page.md")).toBe(page);
    expect(await readdir(at(undos))).toEqual([]);
  });

  test("keeps the new page out of the trash after a redo, too", async () => {
    const redone = await undo((await undo(await moved(top(1), { folder: "tasks" }))).id);
    const page = await read("tasks/two/page.md");
    const undone = await stopped(redone.id);
    await write("trip/page.md", "Edited\n");
    expect((await recover(undone))?.steps).toMatchObject([
      { blocks: "unconfirmed", kept: ["tasks/two"] },
    ]);
    expect(await read("tasks/two/page.md")).toBe(page);
  });

  test("reports no copy in the destination when the blocks had left it before the stop", async () => {
    const undone = await stopped(await moved(top(1), { target: "lisbon" }));
    await write("trip/page.md", "Edited\n");
    expect((await recover(undone))?.steps).toMatchObject([{ blocks: "unconfirmed", kept: [] }]);
    expect(await read("trip/page.md")).toBe("Edited\n");
    expect(await read("lisbon/page.md")).toBe("Hello\n");
  });

  test("still removes the copy when the destination was edited elsewhere after the stop", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const left = await read("lisbon/page.md");
    const undone = await stopped(id);
    await write("lisbon/page.md", `New\n\n${left}`);
    expect((await recover(undone))?.steps).toMatchObject([{ kept: [] }]);
    expect(await read("lisbon/page.md")).toBe("New\n\nHello\n");
  });

  test("doesn't restore a block twice if it was edited after the stop", async () => {
    const undone = await stopped(await moved(top(1), { target: "lisbon" }));
    await write("trip/page.md", "One\n\nTwo, edited\n\nThree\n");
    expect((await recover(undone))?.steps).toMatchObject([{ kept: [] }]);
    expect(await read("trip/page.md")).toBe("One\n\nTwo, edited\n\nThree\n");
  });
});

describe("what an undo needs", () => {
  const texts = ".nido/undo/block-moves";
  const week = 7 * 24 * 60 * 60 * 1000;
  beforeEach(async () => {
    await write("trip/page.md", "One\n\nThe door code is 4711.\n");
    await write("lisbon/page.md", "Hello\n");
  });

  test("keeps the text out of the record, unreadable for others and ignored by Git", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    const undone = await undo(id);
    for (const record of await readdir(at(".nido/audit/block-moves"))) {
      expect(await read(`.nido/audit/block-moves/${record}`)).not.toContain("4711");
    }
    expect(await read(`.nido/audit/undos/${undone.id}.json`)).not.toContain("4711");
    expect(await read(`${texts}/.gitignore`)).toBe("*\n");
    if (process.platform !== "win32") {
      expect((await stat(at(`${texts}/${id}.json`))).mode & 0o777).toBe(0o600);
    }
  });

  test("deletes the text after a week, and then refuses the undo", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    await deleteExpiredBlockMoveTexts(nest, new Date(Date.now() + week - 60_000));
    expect(await readdir(at(texts))).toContain(`${id}.json`);
    await deleteExpiredBlockMoveTexts(nest, new Date(Date.now() + week + 60_000));
    expect(await readdir(at(texts))).toEqual([".gitignore"]);
    await expect(undo(id)).rejects.toMatchObject({ code: "too-old" });
    expect(await read("trip/page.md")).toBe("One\n");
    expect(await read("lisbon/page.md")).toContain("4711");
  });

  test("keeps the text an unfinished undo needs", async () => {
    const id = await moved(top(1), { target: "lisbon" });
    await write(".nido/transactions/undos/x.json", JSON.stringify({ changeId: id }));
    await deleteExpiredBlockMoveTexts(nest, new Date(Date.now() + week + 60_000));
    expect(await readdir(at(texts))).toContain(`${id}.json`);
  });
});

describe("undoing a move into a new page", () => {
  const trip = "# Hotel\n\nQuiet room\n\nEnd [h](#hotel)\n";
  beforeEach(() => write("trip/page.md", trip));

  test("restores the source and trashes the new page on undo, then restores the move on redo", async () => {
    const id = await moved(top(0, 2), { folder: "tasks" });
    const [page, left] = [await read("tasks/hotel/page.md"), await read("trip/page.md")];
    const undone = await undo(id);
    expect(undone.steps).toMatchObject([
      { action: "move-blocks", path: "trip", kept: [] },
      { action: "trash", path: "tasks/hotel" },
    ]);
    expect(await read("trip/page.md")).toBe(trip);
    expect(await readdir(at("tasks"))).toEqual([]);

    const redone = await undo(undone.id);
    expect(redone.steps).toMatchObject([
      { action: "restore", path: "tasks/hotel" },
      { action: "move-blocks", path: "trip", blocks: "removed", kept: [] },
    ]);
    expect(await read("tasks/hotel/page.md")).toBe(page);
    expect(await read("trip/page.md")).toBe(left);
  });

  test("keeps a new page edited after the move", async () => {
    const id = await moved(top(0, 2), { folder: "tasks" });
    await write("tasks/hotel/page.md", `${await read("tasks/hotel/page.md")}\nBooked\n`);
    expect((await undo(id)).steps).toMatchObject([
      { action: "move-blocks", path: "trip", kept: ["tasks/hotel"] },
    ]);
    expect(await read("trip/page.md")).toBe(trip);
    expect((await stat(at("tasks/hotel/page.md"))).isFile()).toBe(true);
  });

  test("restores the blocks after the only new page is renamed and keeps that page", async () => {
    const id = await moved(top(1), { folder: "tasks" });
    await renamePage(nest, "tasks/quiet-room", "Calm room", { authority: "local-api" });
    expect((await undo(id)).steps).toMatchObject([
      { action: "move-blocks", path: "trip", kept: ["tasks/calm-room"] },
    ]);
    expect(await read("trip/page.md")).toBe(trip);
    expect(await readdir(at("tasks"))).toEqual(["calm-room"]);
  });

  describe("with a page for each block", () => {
    const list = "- Hotel\n- Train\n- Food\n";
    beforeEach(() => write("trip/page.md", list));

    async function movedEach() {
      const items = { parent: "b0", from: 0, to: 3 };
      const leaving = { path: "trip", revision: textRevision(list, false), blocks: items };
      const answer = await moveBlocksToFolder(
        nest,
        { ...leaving, folder: "tasks", newPages: "each" },
        options,
      );
      if (answer.status !== "moved" || answer.changeId === null) throw new Error(answer.status);
      return answer.changeId;
    }

    /** Count how often `run` writes the catalog. */
    async function refreshes(run: () => Promise<unknown>) {
      const writes = spyOn(catalogState, "commitCatalogState");
      try {
        await run();
        return writes.mock.calls.length;
      } finally {
        writes.mockRestore();
      }
    }

    test("scans the Nest once on undo and once on redo, even with multiple pages", async () => {
      const id = await movedEach();
      await refreshNestCatalog(nest);
      const pages = async () =>
        (await refreshNestCatalog(nest)).index.entries
          .filter(({ path, status }) => path.startsWith("tasks/") && status === "present")
          .flatMap(({ kind, path, id: pageId }) => (kind === "page" ? [[path, pageId]] : []));
      const before = await pages();
      expect(before.map(([path]) => path)).toEqual(["tasks/food", "tasks/hotel", "tasks/train"]);

      let undone = "";
      expect(await refreshes(async () => (undone = (await undo(id)).id))).toBe(1);
      expect(await read("trip/page.md")).toBe(list);
      expect(await pages()).toEqual([]);

      expect(await refreshes(() => undo(undone))).toBe(1);
      expect(await pages()).toEqual(before);
    });

    test("looks for new pages once when one was renamed and another is in the trash", async () => {
      const id = await movedEach();
      await renamePage(nest, "tasks/hotel", "Hostel", { authority: "local-api" });
      await moveToTrash(nest, at("tasks/train"), { authority: "local-api" });
      const lookups = spyOn(idMap, "buildIdMap");
      const scans = () => lookups.mock.calls.filter(([, how]) => how?.fresh).length;
      try {
        let undone = "";
        expect(await refreshes(async () => (undone = (await undo(id)).id))).toBe(1);
        expect(scans()).toBe(1);
        expect(await read("trip/page.md")).toBe(list);

        await renamePage(nest, "tasks/hostel", "Inn", { authority: "local-api" });
        lookups.mockClear();
        expect(await refreshes(() => undo(undone))).toBe(1);
        expect(scans()).toBe(1);
      } finally {
        lookups.mockRestore();
      }
    });

    test("lists renamed and moved pages in `kept` at their current paths", async () => {
      const id = await movedEach();
      await renamePage(nest, "tasks/hotel", "Hostel", { authority: "local-api" });
      await mkdir(at("later"));
      await rename(at("tasks/train"), at("later/train"));
      expect((await undo(id)).steps).toMatchObject([
        { action: "move-blocks", path: "trip", kept: ["tasks/hostel", "later/train"] },
        { action: "trash", path: "tasks/food" },
      ]);
      expect(await read("trip/page.md")).toBe(list);
      expect(await readdir(at("tasks"))).toEqual(["hostel"]);
      expect(await readdir(at("later"))).toEqual(["train"]);
    });

    test("finds a renamed page when another page has its old path", async () => {
      const id = await movedEach();
      await renamePage(nest, "tasks/hotel", "Hostel", { authority: "local-api" });
      const other =
        "---\ntitle: Hotel\nnido:\n  schema: nido.page.v1\n  id: 019a3a3f-0000-7000-8000-000000000009\n---\nOther\n";
      await write("tasks/hotel/page.md", other);
      expect((await undo(id)).steps).toMatchObject([
        { action: "move-blocks", kept: ["tasks/hostel"] },
        { action: "trash", path: "tasks/train" },
        { action: "trash", path: "tasks/food" },
      ]);
      expect(await read("tasks/hotel/page.md")).toBe(other);
    });

    test("lists renamed and edited pages in `kept` again after a redo", async () => {
      const id = await movedEach();
      await renamePage(nest, "tasks/hotel", "Hostel", { authority: "local-api" });
      await write("tasks/train/page.md", `${await read("tasks/train/page.md")}Booked\n`);
      const undone = await undo(id);
      const redone = await undo(undone.id);
      expect(redone.steps).toMatchObject([
        { action: "restore", path: "tasks/food" },
        { action: "move-blocks", blocks: "removed", kept: [] },
      ]);
      await renamePage(nest, "tasks/hostel", "Inn", { authority: "local-api" });
      expect((await undo(redone.id)).steps).toMatchObject([
        { action: "move-blocks", blocks: "restored", kept: ["tasks/train", "tasks/inn"] },
        { action: "trash", path: "tasks/food" },
      ]);
      expect(await read("trip/page.md")).toBe(list);
    });

    test("refuses a redo when a page that kept its copy is gone", async () => {
      const id = await movedEach();
      await renamePage(nest, "tasks/hotel", "Hostel", { authority: "local-api" });
      const undone = await undo(id);
      await moveToTrash(nest, at("tasks/hostel"), { authority: "local-api" });
      await expect(undo(undone.id)).rejects.toThrow("`tasks/hostel` has changed");
      expect(await read("trip/page.md")).toBe(list);
      expect(await readdir(at("tasks"))).toEqual([]);
    });

    test("excludes pages already in the trash from `kept`", async () => {
      const id = await movedEach();
      await moveToTrash(nest, at("tasks/hotel"), { authority: "local-api" });
      expect((await undo(id)).steps).toMatchObject([
        { action: "move-blocks", kept: [] },
        { action: "trash", path: "tasks/train" },
        { action: "trash", path: "tasks/food" },
      ]);
    });
  });
});

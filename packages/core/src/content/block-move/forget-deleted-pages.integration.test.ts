import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { claimChange, releaseChange } from "../change-runner.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { textRevision } from "../page-edit/text-revision.js";
import { purgeExpiredTrash } from "../trash-purge.js";
import {
  deleteItem,
  deleteTrashEntry,
  describeEmptyTrash,
  emptyTrash,
  type DeleteOptions,
} from "../trash-delete.js";
import { restoreFromTrash } from "../trash-restore.js";
import { moveToTrash } from "../trash.js";
import { listUnfinishedUndos, recoverUndo, undoChange } from "../undo/undo.js";
import { forgetDeletedPages, type KnownMoves } from "./forget-deleted-pages.js";
import { moveBlocksToPage } from "./move-blocks.js";
import { moveBlocksToFolder } from "./move-to-folder.js";

const TRIP = "019a4b2e-0000-7000-8000-0000000000a1";
const LISBON = "019a4b2e-0000-7000-8000-0000000000a2";
const LINKS = "019a4b2e-0000-7000-8000-0000000000a3";
const DAY = 24 * 60 * 60 * 1000;
const yes: DeleteOptions = { authority: "local-api", confirmed: true };

let nest: string;
beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-forget-pages-"));
  await mkdir(join(nest, ".nido"));
  await write("work/trip/page.md", page(TRIP, "Stay\n\n# Secret plan\n\nEnd\n"));
  await write("lisbon/page.md", page(LISBON, "Hello\n"));
  await write("links.md", page(LINKS, "See [plan](work/trip#secret-plan)\n"));
});
afterEach(() => rm(nest, { recursive: true, force: true }));

const page = (id: string | null, body: string) =>
  id === null ? body : `---\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\n${body}`;
const at = (path: string) => join(nest, ...path.split("/"));
const read = (path: string) => readFile(at(path), "utf8");
async function write(path: string, text: string) {
  await mkdir(dirname(at(path)), { recursive: true });
  await writeFile(at(path), text);
}

/** Move the heading from `work/trip` to `lisbon`, which updates the link in `links.md`. */
async function moveHeading(from = "work/trip") {
  const revision = textRevision(await read(`${from}/page.md`), false);
  const answer = await moveBlocksToPage(
    nest,
    { path: from, revision, blocks: { parent: null, from: 1, to: 2 }, target: "lisbon" },
    { parser: mdastParser, nestId: "n", authority: "local-api" },
  );
  if (answer.status !== "moved" || answer.changeId === null) throw new Error(answer.status);
  return answer.changeId;
}

const undo = (id: string) => undoChange(nest, id, { authority: "local-api" });
const trash = (path: string) => moveToTrash(nest, path, { authority: "local-api" });

/** Everything kept under `.nido`, apart from the trash. */
async function keptText(): Promise<string> {
  const files = await readdir(at(".nido"), { recursive: true, withFileTypes: true });
  const texts = files
    .filter((file) => file.isFile())
    .map((file) => join(file.parentPath, file.name))
    .filter((file) => !file.startsWith(at(".nido/trash")))
    .map((file) => readFile(file, "utf8"));
  return (await Promise.all(texts)).join("\n");
}

/** The undo files that still have page text. */
async function keptUndoText(): Promise<string> {
  const folder = at(".nido/undo/block-moves");
  const files = (await readdir(folder)).map((name) => readFile(join(folder, name), "utf8"));
  // A cleared file keeps only the path of the deleted page.
  return (await Promise.all(files)).filter((text) => !text.includes('"pages":[]')).join("\n");
}

async function expectForgotten(id: string, path: string) {
  expect(await keptText()).not.toContain("Secret plan");
  await expect(undo(id)).rejects.toMatchObject({
    code: "deleted",
    message: `Unable to undo: the saved text for \`${path}\` was cleared for permanent deletion.`,
  });
}

describe("permanently deleting a page changed by a block move", () => {
  test.each([
    ["the source", "work/trip", "work/trip"],
    ["the destination", "lisbon", "lisbon"],
    ["a page whose link was updated", "links.md", "links.md"],
    ["a folder with the source", "work", "work/trip"],
    ["the source's file", "work/trip/page.md", "work/trip"],
  ])("deletes the undo text for %s", async (_, deleted, path) => {
    const id = await moveHeading();
    expect(await keptText()).toContain("Secret plan");
    await deleteItem(nest, deleted, yes);
    await expectForgotten(id, path);
  });

  test("clears undo text when a page is permanently deleted from the trash", async () => {
    const ways = [
      async (entryId: string) => void (await deleteTrashEntry(nest, entryId, yes)),
      async () => {
        const { entryIds } = await describeEmptyTrash(nest);
        await emptyTrash(nest, { ...yes, entryIds });
      },
      async () => {
        const now = () => new Date(Date.now() + 40 * DAY);
        expect((await purgeExpiredTrash(nest, { retention: "30-days", now })).deleted).toBe(1);
      },
    ];
    const source = await read("work/trip/page.md");
    for (const deleteForGood of ways) {
      await write("work/trip/page.md", source);
      const id = await moveHeading();
      const entry = await trash("work");
      expect(await keptText()).toContain("Secret plan");
      await deleteForGood(entry.id);
      await expectForgotten(id, "work/trip");
    }
  });

  test("clears undo text when a page created by the move is deleted, even after a rename", async () => {
    const source = await read("work/trip/page.md");
    for (const name of ["Secret plan", "journey"]) {
      await write("work/trip/page.md", source);
      const answer = await moveBlocksToFolder(
        nest,
        {
          path: "work/trip",
          revision: textRevision(source, false),
          blocks: { parent: null, from: 1, to: 3 },
          folder: "work",
          newPages: "one",
        },
        { parser: mdastParser, nestId: "n", authority: "local-api" },
      );
      if (answer.status !== "moved" || answer.changeId === null) throw new Error(answer.status);
      const { path } = answer.targets[0]!;
      const now = name === "journey" ? "work/journey" : path;
      if (now !== path) await rename(at(path), at(now));
      expect(JSON.stringify(await readdir(at(".nido/undo/block-moves")))).toContain(
        answer.changeId,
      );
      await deleteItem(nest, now, yes);
      await expect(undo(answer.changeId)).rejects.toMatchObject({
        code: "deleted",
        message: `Unable to undo: the saved text for \`${path}\` was cleared for permanent deletion.`,
      });
      expect(await read(`.nido/undo/block-moves/${answer.changeId}.json`)).not.toContain("End");
    }
  });

  test("allows undo after a page is restored from the trash", async () => {
    const id = await moveHeading();
    const entry = await trash("work/trip");
    await restoreFromTrash(nest, entry.id, { authority: "local-api" });
    await undo(id);
    expect(await read("work/trip/page.md")).toContain("# Secret plan");
  });

  test("finds a page by its ID after a rename", async () => {
    const id = await moveHeading();
    await rename(at("work/trip"), at("work/journey"));
    await deleteItem(nest, "work/journey", yes);
    await expectForgotten(id, "work/trip");
  });

  test("clears the saved text for both the move and its undo", async () => {
    const id = await moveHeading();
    const undone = await undo(id);
    await deleteItem(nest, "lisbon", yes);
    await expectForgotten(undone.id, "lisbon");
  });

  test("distinguishes pages without IDs that used the same path at different times", async () => {
    await write("work/trip/page.md", page(null, "Stay\n\n# Old\n\nEnd\n"));
    const entry = await trash("work/trip");
    await write("work/trip/page.md", page(null, "Stay\n\n# Secret plan\n\nEnd\n"));
    const id = await moveHeading();
    await deleteTrashEntry(nest, entry.id, yes);
    expect(await keptText()).toContain("Secret plan");
    await deleteItem(nest, "work/trip", yes);
    await expectForgotten(id, "work/trip");
  });

  test("allows undo after deleting an unrelated page or a copy", async () => {
    const id = await moveHeading();
    await write("other.md", "Other\n");
    await write("copy/page.md", await read("work/trip/page.md"));
    await deleteItem(nest, "other.md", yes);
    await deleteItem(nest, "copy", yes);
    // Recreate the page at its original path while the old copy is still in the trash.
    const text = await read("work/trip/page.md");
    const entry = await trash("work/trip");
    await write("work/trip/page.md", text);
    await deleteTrashEntry(nest, entry.id, yes);
    await undo(id);
    expect(await read("work/trip/page.md")).toContain("# Secret plan");
  });

  test("allows undo after deleting a symlink to the source page", async () => {
    // Use a page without an ID to test whether the symlink path alone triggers cleanup.
    await write("work/trip/page.md", page(null, "Stay\n\n# Secret plan\n\nEnd\n"));
    const id = await moveHeading();
    const outside = at("elsewhere");
    await rename(at("work/trip"), outside);
    await symlink(outside, at("work/trip"), "junction");
    await deleteItem(nest, "work/trip", yes);
    expect(await keptText()).toContain("Secret plan");
    await rename(outside, at("work/trip"));
    await undo(id);
  });

  test("removes temporary files and unreadable undo files that still contain page text", async () => {
    await moveHeading();
    const folder = ".nido/undo/block-moves";
    await write(`${folder}/x.json.nido-${TRIP}.tmp`, "Secret plan");
    await write(`${folder}/${LINKS}.json`, '{"cut": "Secret plan');
    await deleteItem(nest, "work/trip", yes);
    expect(await keptText()).not.toContain("Secret plan");
  });
});

describe("permanently deleting a page an unfinished undo needs", () => {
  /** Stop the undo of `id` after the heading is back in the source, before it leaves the rest. */
  async function stopUndo(id: string) {
    const [lisbon, links] = [await read("lisbon/page.md"), await read("links.md")];
    let reads = 0;
    const now = () => {
      reads += 1;
      if (reads === 3) throw new Error("No clock");
      return new Date();
    };
    await expect(undoChange(nest, id, { authority: "local-api", now })).rejects.toMatchObject({
      code: "incomplete",
    });
    await write("lisbon/page.md", lisbon);
    await write("links.md", links);
    expect(await read("work/trip/page.md")).toContain("# Secret plan");
    const [unfinished] = (await listUnfinishedUndos(nest)).undos;
    return unfinished!.id;
  }

  /** Stop the undo of `id` before it saves its own text or writes a page. */
  async function stopUndoAtStart(id: string) {
    const trip = await read("work/trip/page.md");
    const undone = await stopUndo(id);
    await write("work/trip/page.md", trip);
    const journal = `.nido/transactions/undos/${undone}.json`;
    const { pendingTransferId, ...rest } = JSON.parse(await read(journal));
    await rm(at(`.nido/undo/block-moves/${pendingTransferId}.json`));
    await write(journal, JSON.stringify({ ...rest, pendingTransferId: null }));
    return undone;
  }
  const stops: [string, (id: string) => Promise<string>][] = [
    ["at its start", stopUndoAtStart],
    ["after the first page", stopUndo],
  ];

  test.each(["links.md", "lisbon"])("finishes the undo first for %s", async (path) => {
    const id = await moveHeading();
    const undone = await stopUndo(id);
    await deleteItem(nest, path, yes);
    expect((await listUnfinishedUndos(nest)).undos).toEqual([]);
    if (path !== "lisbon") expect(await read("lisbon/page.md")).not.toContain("# Secret plan");
    expect(await read("work/trip/page.md")).toContain("# Secret plan");
    await expectForgotten(undone, path);
  });

  for (const [when, stop] of stops) {
    test.each([
      ["the source", () => deleteItem(nest, "work/trip", yes)],
      ["a folder with the source", () => deleteItem(nest, "work", yes)],
      [
        "the source from the trash",
        async () => deleteTrashEntry(nest, (await trash("work/trip")).id, yes),
      ],
    ])(
      `keeps the blocks in the other page after deleting %s, undo stopped ${when}`,
      async (_, deleteForGood) => {
        const id = await moveHeading();
        const undone = await stop(id);
        const [lisbon, links] = [await read("lisbon/page.md"), await read("links.md")];
        expect(lisbon).toContain("# Secret plan");
        await deleteForGood();
        expect(await keptText()).not.toContain("Secret plan");
        // Recovery can't take the blocks out later either. It ends the undo.
        await expect(recoverUndo(nest, undone, { authority: "local-api" })).rejects.toMatchObject({
          code: "deleted",
        });
        expect((await listUnfinishedUndos(nest)).undos).toEqual([]);
        expect(await read("lisbon/page.md")).toBe(lisbon);
        expect(await read("links.md")).toBe(links);
      },
    );
  }

  test.each(["links.md", "lisbon"])(
    "clears text saved while finishing the undo for %s without an ID",
    async (path) => {
      const file = path === "lisbon" ? "lisbon/page.md" : path;
      await write(
        file,
        `Private note\n\nSee [plan](${path === "lisbon" ? "../" : ""}work/trip#secret-plan)\n`,
      );
      const id = await moveHeading();
      await stopUndoAtStart(id);
      expect(await keptText()).toContain("Private note");
      await deleteItem(nest, path, yes);
      expect((await listUnfinishedUndos(nest)).undos).toEqual([]);
      expect(await read("work/trip/page.md")).toContain("# Secret plan");
      expect(await keptText()).not.toContain("Private note");
    },
  );

  test("still deletes the page and clears the text when the undo can't be finished", async () => {
    const id = await moveHeading();
    const undone = await stopUndo(id);
    // Recovery is refused while the undo seems to be running.
    const journal = `.nido/transactions/undos/${undone}.json`;
    const runner = await claimChange(undone);
    await write(journal, JSON.stringify({ ...JSON.parse(await read(journal)), runner }));
    try {
      await deleteItem(nest, "links.md", yes);
    } finally {
      releaseChange(undone);
    }
    await expect(read("links.md")).rejects.toThrow();
    expect(await keptText()).not.toContain("Secret plan");
    await expect(recoverUndo(nest, undone, { authority: "local-api" })).rejects.toMatchObject({
      code: "deleted",
    });
  });
});

describe("permanently deleting a new page an unfinished undo or redo needs", () => {
  /** Move the heading and the text below it to a new page in `work`. */
  async function moveToNewPage() {
    const revision = textRevision(await read("work/trip/page.md"), false);
    const answer = await moveBlocksToFolder(
      nest,
      {
        path: "work/trip",
        revision,
        blocks: { parent: null, from: 1, to: 3 },
        folder: "work",
        newPages: "one",
      },
      { parser: mdastParser, nestId: "n", authority: "local-api" },
    );
    if (answer.status !== "moved" || answer.changeId === null) throw new Error(answer.status);
    return { id: answer.changeId, path: answer.targets[0]!.path };
  }

  /** Stop the undo of `id` before it saves the record of its block move, then put `kept` back. */
  async function stopAtRecord(id: string, kept: Record<string, string> = {}) {
    let reads = 0;
    let isMovingBlocks = false;
    const now = () => {
      if (isMovingBlocks) reads += 1;
      if (reads === 2) throw new Error("No clock");
      return new Date();
    };
    await expect(
      undoChange(nest, id, {
        authority: "local-api",
        now,
        aroundStep(action, run) {
          isMovingBlocks = action.action === "move-blocks";
          return run();
        },
      }),
    ).rejects.toMatchObject({ code: "incomplete" });
    for (const [path, text] of Object.entries(kept)) await write(path, text);
    const [unfinished] = (await listUnfinishedUndos(nest)).undos;
    return unfinished!.id;
  }

  test("puts the blocks back and deletes the new page instead of moving it to trash", async () => {
    const { id, path } = await moveToNewPage();
    await stopAtRecord(id);
    await deleteItem(nest, path, yes);
    expect((await listUnfinishedUndos(nest)).undos).toEqual([]);
    expect(await read("work/trip/page.md")).toContain("# Secret plan");
    await expect(readdir(at(path))).rejects.toThrow();
    expect((await describeEmptyTrash(nest)).entryIds).toEqual([]);
    expect(await keptUndoText()).not.toContain("Secret plan");
  });

  test("keeps the blocks in the page they came from when a redo stopped", async () => {
    const { id, path } = await moveToNewPage();
    const undone = await undo(id);
    const source = await read("work/trip/page.md");
    const redone = await stopAtRecord(undone.id, { "work/trip/page.md": source });
    expect(await read(`${path}/page.md`)).toContain("End");
    await deleteItem(nest, path, yes);
    await recoverUndo(nest, redone, { authority: "local-api" }).catch(() => undefined);
    expect(await read("work/trip/page.md")).toBe(source);
    expect(await keptUndoText()).not.toContain("Secret plan");
  });

  test("clears the text of the move, its undo, and its redo", async () => {
    const { id, path } = await moveToNewPage();
    await undo((await undo(id)).id);
    expect(await read("work/trip/page.md")).not.toContain("# Secret plan");
    expect(await keptUndoText()).toContain("Secret plan");
    await deleteItem(nest, path, yes);
    expect(await keptUndoText()).not.toContain("Secret plan");
  });
});

describe("deleting several items from the trash", () => {
  test("reads each undo file once, and finds one added in between", async () => {
    const id = await moveHeading();
    const known: KnownMoves = new Map();
    const forget = (path: string) =>
      forgetDeletedPages(nest, { absolutePath: at(path), path, leftAt: new Date() }, known);
    await write("other.md", "Other\n");
    await forget("other.md");
    // A file that can't be read is deleted when it's read.
    const saved = `.nido/undo/block-moves/${id}.json`;
    const text = await read(saved);
    await write(saved, "cut");
    await forget("other.md");
    expect(await read(saved)).toBe("cut");
    await write(saved, text);

    const undone = await undo(id);
    await forget("links.md");
    await expectForgotten(undone.id, "links.md");
  });

  test("clears the text of every deleted page", async () => {
    const id = await moveHeading();
    const undone = await undo(id);
    await trash("work/trip");
    await trash("lisbon");
    const { entryIds } = await describeEmptyTrash(nest);
    expect(await emptyTrash(nest, { ...yes, entryIds })).toEqual({ deleted: 2, stopped: null });
    await expectForgotten(undone.id, "work/trip");
  });
});

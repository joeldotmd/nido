import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import type { ActionTurn, ManyTurnsContext, NestActionContext } from "./context.js";
import {
  createFileAction,
  createFolderAction,
  createMarkdownAction,
  createPageAction,
  createProjectAction,
  pageFromFileAction,
} from "./create-actions.js";
import { ActionInputError, runAction, type Action } from "./define-action.js";
import { deleteAction, trashDeleteAction, trashEmptyAction } from "./delete-actions.js";
import { renameAction } from "./rename-action.js";
import { trashAddAction, trashRestoreAction } from "./trash-actions.js";

let folder = "";

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "nido-writing-actions-"));
  await mkdir(join(folder, ".nido"));
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

type TestContext = NestActionContext & ManyTurnsContext & { authority: "local-cli" };

async function answers<Input extends z.ZodType, Output extends z.ZodType, More extends object>(
  action: Action<Input, Output, TestContext & More>,
  input: z.input<Input>,
  more: More,
) {
  const turns: ActionTurn[] = [];
  const result = await runAction(action, input, {
    ...more,
    folder,
    nestRoot: folder,
    authority: "local-cli",
    inTurn: (turn, task) => {
      turns.push(turn);
      return task();
    },
  });
  expect(action.output.parse(result)).toEqual(result);
  return { result, turns };
}

async function answer<Input extends z.ZodType, Output extends z.ZodType>(
  action: Action<Input, Output, TestContext>,
  input: z.input<Input>,
) {
  const { result, turns } = await answers(action, input, {});
  expect(turns).toHaveLength(1);
  return { result, turn: turns[0]! };
}

describe("item creation", () => {
  const together: ActionTurn = { kind: "together" };

  test("requests a shared turn for folders, files, and Markdown files", async () => {
    expect(await answer(createFolderAction, { folder: ".", name: "Trips" })).toEqual({
      result: { path: "Trips" },
      turn: together,
    });
    expect(await answer(createFileAction, { folder: "Trips", name: "list.txt" })).toEqual({
      result: { path: "Trips/list.txt" },
      turn: together,
    });
    expect(await answer(createMarkdownAction, { folder: "Trips", name: "notes" })).toEqual({
      result: { path: "Trips/notes.md" },
      turn: together,
    });
  });

  test("requests a shared turn for pages, Collections, and projects", async () => {
    for (const { result, turn } of [
      await answer(createPageAction, { folder: "." }),
      await answer(createPageAction, { folder: ".", title: "Books", collection: true }),
      await answer(createProjectAction, { folder: ".", title: "Garden", template: "research" }),
    ]) {
      expect(turn).toEqual(together);
      expect(await readFile(join(folder, result.pagePath), "utf8")).toContain(result.id);
    }
    expect(await readFile(join(folder, "books/page.md"), "utf8")).toContain("collection:");
  });

  test("requests an exclusive turn for the Markdown file and the new page folder", async () => {
    await writeFile(join(folder, "Rome.md"), "Plans\n");
    const { result, turn } = await answer(pageFromFileAction, { path: "Rome.md", title: "Day 1" });
    expect(result).toMatchObject({ path: "Rome/day-1", parentPath: "Rome" });
    expect(turn.kind === "alone" && turn.paths()).toEqual(["Rome.md", "Rome"]);
  });
});

describe("renaming", () => {
  test("requests an exclusive turn for the current folder and its numbered destination", async () => {
    await answer(createPageAction, { folder: ".", title: "Draft" });
    await answer(createFolderAction, { folder: ".", name: "final" });
    const { result, turn } = await answer(renameAction, { path: "draft", title: "Final" });
    expect(result).toMatchObject({ path: "final-2", moved: true });
    expect(turn.kind === "alone" && turn.paths()).toEqual(["draft", "final-2"]);
  });
});

const pathsOf = (turn: ActionTurn) => turn.kind === "alone" && turn.paths();

describe("moving items to trash and restoring them", () => {
  test("takes an exclusive turn to trash an item and restores it without waiting for uploads", async () => {
    await mkdir(join(folder, "box"));
    await writeFile(join(folder, "box/a.txt"), "first");
    const { result: entry, turn } = await answer(trashAddAction, { path: "box/a.txt" });
    expect(entry).toMatchObject({ path: "box/a.txt", authority: "local-cli" });
    expect(pathsOf(turn)).toEqual(["box/a.txt"]);

    const back = await answer(trashRestoreAction, { entryId: entry.id });
    expect(back.result).toMatchObject({ path: "box/a.txt", beside: false, replaced: null });
    expect(pathsOf(back.turn)).toEqual([]);
  });

  test("waits for all uploads before restoring an item with Replace", async () => {
    await answer(trashAddAction, { path: "box/a.txt" });
    await writeFile(join(folder, "box/a.txt"), "second");
    const { result, turn } = await answer(trashRestoreAction, {
      path: "box/a.txt",
      ifTaken: "replace",
    });
    expect(result.replaced).toMatchObject({ path: "box/a.txt" });
    expect(await readFile(join(folder, "box/a.txt"), "utf8")).toBe("first");
    expect(turn.kind).toBe("alone");
    expect(pathsOf(turn)).toBeUndefined();
  });

  test("rejects a restore with both an entry ID and a path or with neither", async () => {
    const before = await readdir(join(folder, "box"));
    for (const input of [{}, { entryId: "e", path: "box/a.txt" }]) {
      const refused = await answer(trashRestoreAction, input).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(ActionInputError);
    }
    expect(await readdir(join(folder, "box"))).toEqual(before);
  });
});

describe("deleting items permanently", () => {
  const yes = { confirmed: true };
  async function trashed(name: string) {
    await writeFile(join(folder, name), name);
    return (await answer(trashAddAction, { path: name })).result.id;
  }
  const entries = async () => (await readdir(join(folder, ".nido/trash"))).length;

  test("takes one exclusive turn to delete an item or a trash entry", async () => {
    await writeFile(join(folder, "old.txt"), "old");
    const item = await answers(deleteAction, { path: "old.txt" }, yes);
    expect(item.result).toEqual({ path: "old.txt", kind: "file", items: null });
    expect(item.turns.map(pathsOf)).toEqual([["old.txt"]]);

    const entryId = await trashed("old.txt");
    const entry = await answers(trashDeleteAction, { entryId }, yes);
    expect(entry.result).toMatchObject({ entryId, path: "old.txt" });
    expect(entry.turns.map(pathsOf)).toEqual([[]]);
  });

  test("takes one exclusive turn per selected trash entry and one for cleanup", async () => {
    const entryIds = [await trashed("one.txt"), await trashed("two.txt")];
    const kept = await trashed("three.txt");
    const { result, turns } = await answers(trashEmptyAction, { entryIds }, yes);
    expect(result).toEqual({ deleted: 2, stopped: null });
    expect(turns.map(pathsOf)).toEqual([[], [], []]);
    await answers(trashDeleteAction, { entryId: kept }, yes);
  });

  test("requires confirmation in the context and rejects it in the input", async () => {
    await writeFile(join(folder, "keep.txt"), "keep");
    const entryId = await trashed("kept.txt");
    const before = await entries();
    const no = { confirmed: undefined };
    const attempts = [
      (input: object, more: { confirmed: boolean | undefined }) =>
        answers(deleteAction, { path: "keep.txt", ...input }, more),
      (input: object, more: { confirmed: boolean | undefined }) =>
        answers(trashDeleteAction, { entryId, ...input }, more),
      (input: object, more: { confirmed: boolean | undefined }) =>
        answers(trashEmptyAction, { entryIds: [entryId], ...input }, more),
    ];
    for (const attempt of attempts) {
      const inInput = await attempt({ confirmed: true }, yes).catch((error: unknown) => error);
      expect(inInput).toBeInstanceOf(ActionInputError);
      const without = await attempt({}, no).catch((error: unknown) => error);
      expect(without).toMatchObject({ code: "not-confirmed" });
    }
    expect(await readFile(join(folder, "keep.txt"), "utf8")).toBe("keep");
    expect(await entries()).toBe(before);
  });
});

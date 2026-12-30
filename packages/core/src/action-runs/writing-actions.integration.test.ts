import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import type { ActionTurn, NestActionContext, WritingContext } from "./context.js";
import {
  createFileAction,
  createFolderAction,
  createMarkdownAction,
  createPageAction,
  createProjectAction,
  pageFromFileAction,
} from "./create-actions.js";
import { ActionInputError, runAction, type Action } from "./define-action.js";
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

/** Validate the result against the output schema and return it with the action's only turn. */
async function answer<Input extends z.ZodType, Output extends z.ZodType>(
  action: Action<
    Input,
    Output,
    NestActionContext & WritingContext<z.output<Output>> & { authority: "local-cli" }
  >,
  input: z.input<Input>,
) {
  const turns: ActionTurn[] = [];
  const result = await runAction(action, input, {
    folder,
    nestRoot: folder,
    authority: "local-cli",
    inTurn: (turn, task) => {
      turns.push(turn);
      return task();
    },
  });
  expect(action.output.parse(result)).toEqual(result);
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

describe("moving items to trash and restoring them", () => {
  const pathsOf = (turn: ActionTurn) => turn.kind === "alone" && turn.paths();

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

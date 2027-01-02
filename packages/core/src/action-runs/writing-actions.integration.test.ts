import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import type { PageEdit } from "../content/content-contract.js";
import { mdastParser } from "../content/markdown/mdast-parser.js";
import { textRevision } from "../content/page-edit/text-revision.js";
import { moveToTrash } from "../content/trash.js";
import type { UploadFile } from "../content/upload.js";
import { buildSampleHome } from "../testing/index.js";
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
import { moveBlocksAction } from "./move-blocks-action.js";
import { renameAction } from "./rename-action.js";
import { textEditAction, textRestoreAction } from "./text-actions.js";
import { trashAddAction, trashRestoreAction } from "./trash-actions.js";
import { textReplaceAction } from "./text-replace-action.js";
import { uploadAction, uploadCheckAction } from "./upload-actions.js";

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
    folder,
    nestRoot: folder,
    authority: "local-cli",
    ...more,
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

describe("creation with text", () => {
  const read = (path: string) => readFile(join(folder, path), "utf8");
  const refusal = (run: Promise<unknown>) => run.catch((error: unknown) => error);

  test("writes the new page's text below its frontmatter", async () => {
    const text = "Sow in April.\n\n---\n\n- Beans";
    const { result } = await answer(createPageAction, { folder: ".", title: "Seeds", text });
    const saved = await read(result.pagePath);
    expect(saved).toContain(result.id);
    expect(saved).toEndWith(`\n---\n${text}\n`);

    await writeFile(join(folder, "orchard.md"), "Plan\n");
    const child = await answer(pageFromFileAction, { path: "orchard.md", title: "Beds", text });
    expect(child.result).toMatchObject({ path: "orchard/beds", parentPath: "orchard" });
    expect(await read("orchard/beds/page.md")).toEndWith(`\n---\n${text}\n`);
    expect(await read("orchard/page.md")).toBe("Plan\n");
  });

  test("writes text exactly as given without overwriting an existing file", async () => {
    const text = "\uFEFFa\r\nb";
    const input = { folder: ".", name: "beans.txt", text };
    expect((await answer(createFileAction, input)).result).toEqual({ path: "beans.txt" });
    expect(await read("beans.txt")).toBe(text);
    expect(await refusal(answer(createFileAction, { ...input, text: "new" }))).toMatchObject({
      code: "name-taken",
    });
    expect(await read("beans.txt")).toBe(text);
  });

  test("refuses frontmatter in a page's text before creating or converting anything", async () => {
    await writeFile(join(folder, "shed.md"), "Tools\n");
    const before = await readdir(folder);
    for (const text of ["---\ntags: [a]\n---\nHi\n", "\uFEFF---\r\n---\r\nHi"]) {
      for (const run of [
        answer(createPageAction, { folder: ".", title: "Copy", text }),
        answer(pageFromFileAction, { path: "shed.md", title: "Copy", text }),
      ]) {
        expect(await refusal(run)).toMatchObject({ code: "has-frontmatter" });
      }
    }
    expect(await readdir(folder)).toEqual(before);
  });

  test("refuses a page ID in a Markdown file's text but accepts other frontmatter", async () => {
    const id = "0197a3c4-7d2e-7c1a-9b3f-1234567890ab";
    const nido = `nido:\n  schema: nido.page.v1\n  id: ${id}\n`;
    for (const text of [
      `---\n${nido}---\nHi\n`,
      `---\n${nido}`,
      `---\ntitle: a: b\n${nido}---\n`,
      "---\nnido:\n  id: mine\n---\n",
    ]) {
      const run = answer(createFileAction, { folder: ".", name: "copy.MD", text });
      expect(await refusal(run)).toMatchObject({ code: "has-page-id" });
    }
    expect(await readdir(folder)).not.toContain("copy.MD");
    const text = "---\ntags: [a]\n---\nHi\n";
    await answer(createFileAction, { folder: ".", name: "tagged.md", text });
    expect(await read("tagged.md")).toBe(text);
    await answer(createFileAction, { folder: ".", name: "sample.txt", text: `---\n${nido}---\n` });
    expect(await read("sample.txt")).toContain(id);
  });

  test("refuses text with a zero byte", async () => {
    const run = answer(createFileAction, { folder: ".", name: "zero.txt", text: "a\0b" });
    expect(await refusal(run)).toBeInstanceOf(ActionInputError);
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

describe("uploads", () => {
  async function* sent(...paths: string[]): AsyncGenerator<UploadFile> {
    for (const path of paths) yield { path, content: new Blob([path]).stream() };
  }

  test("takes a `receive` turn for the folder and an `alone` turn for the destinations", async () => {
    await answer(createFolderAction, { folder: ".", name: "drop" });
    await writeFile(join(folder, "drop/a.txt"), "old");
    const { result, turns } = await answers(
      uploadAction,
      { folder: "drop", choices: { "a.txt": "keep-both" } },
      { files: sent("a.txt", "photos/b.png") },
    );
    expect(result.items).toEqual([
      { name: "a.txt", path: "drop/a (2).txt", outcome: "kept-both" },
      { name: "photos", path: "drop/photos", outcome: "created" },
    ]);
    const [receive, place] = turns;
    expect(turns).toHaveLength(2);
    expect(receive?.kind === "receive" && receive.folder()).toBe("drop");
    expect(place?.kind === "alone" && place.paths()).toEqual(["drop/a.txt", "drop/photos"]);
  });

  test("reports name conflicts and suggests available names without taking a turn", async () => {
    const input = { folder: "drop", items: [{ name: "a.txt", kind: "file" as const }] };
    const { result, turns } = await answers(uploadCheckAction, input, {});
    expect(result.clashes).toEqual([
      { name: "a.txt", existing: "file", keepBothName: "a (3).txt" },
    ]);
    expect(turns).toEqual([]);
  });

  test("rejects an invalid upload plan before requesting a turn or reading any files", async () => {
    let read = false;
    let asked = false;
    async function* files(): AsyncGenerator<UploadFile> {
      read = true;
    }
    const run = runAction(uploadAction, JSON.parse('{"folder": "drop", "choices": {"a": "eat"}}'), {
      folder,
      nestRoot: folder,
      authority: "local-cli",
      files: files(),
      inTurn: (_turn, task) => {
        asked = true;
        return task();
      },
    });
    expect(await run.catch((error: unknown) => error)).toBeInstanceOf(ActionInputError);
    expect({ read, asked }).toEqual({ read: false, asked: false });
  });
});

describe("page text", () => {
  const retype = (index: number, value: string): PageEdit => ({
    parent: null,
    from: index,
    to: index + 1,
    blocks: [
      {
        kind: "new",
        data: { type: "paragraph", inline: [{ type: "text", value }] },
        continues: `b${index}`,
        children: [],
      },
    ],
  });
  const revision = textRevision("one\n\ntwo\n", false);

  test("saves edits in one `together` turn and reports what changed", async () => {
    const input = { path: "plan.md", id: "plan", revision };
    const more = { parser: mdastParser };
    const edit = (blockEdits: PageEdit[], startText?: string) =>
      answers(textEditAction, { ...input, blockEdits, startText }, more);
    await writeFile(join(folder, "plan.md"), "one\n\ntwo\n");
    const { result, turns } = await edit([retype(1, "TWO")]);
    expect(result).toMatchObject({ status: "saved", path: "plan.md" });
    expect(await readFile(join(folder, "plan.md"), "utf8")).toBe("one\n\nTWO\n");
    expect(turns).toEqual([{ kind: "together" }]);

    expect((await edit([retype(0, "ONE")])).result).toEqual({ status: "send-start-text" });
    const merged = await edit([retype(0, "ONE")], "one\n\ntwo\n");
    expect(merged.result).toMatchObject({ status: "saved", report: { fromOutside: true } });
    expect(merged.result).toHaveProperty("own.revision");
    expect(await readFile(join(folder, "plan.md"), "utf8")).toBe("ONE\n\nTWO\n");
    const refused = await edit([retype(9, "nine")], "one\n\ntwo\n");
    expect(refused.result).toMatchObject({ status: "refused", refused: [{ edit: 0 }] });
    const nowhere = await answers(
      textEditAction,
      { ...input, blockEdits: [] },
      { ...more, findPage: async () => null },
    );
    expect(nowhere.result).toEqual({ status: "not-found" });
  });

  test("replaces text in one `together` turn and checks the edits first", async () => {
    await writeFile(join(folder, "list.txt"), "milk\n");
    const run = (...edits: z.input<typeof textReplaceAction.input>["edits"]) =>
      answer(textReplaceAction, { path: "list.txt", edits });
    const { result, turn } = await run({ oldText: "milk", newText: "tea" }, { newText: "string" });
    expect(result).toEqual({ status: "replaced", path: "list.txt", replaced: 2 });
    expect(turn).toEqual({ kind: "together" });
    expect(await readFile(join(folder, "list.txt"), "utf8")).toBe("tea\nstring\n");
    expect((await run({ oldText: "milk", newText: "" })).result).toEqual({
      status: "no-match",
      edit: 0,
    });
    for (const edits of [
      [],
      Array.from({ length: 51 }, () => ({ newText: "a" })),
      [{ oldText: "", newText: "a" }],
      [{ newText: "" }],
      [{ newText: "a", all: true }],
      [{ oldText: "tea", newText: "\0" }],
    ]) {
      expect(await run(...edits).catch((error: unknown) => error)).toBeInstanceOf(ActionInputError);
    }
  });

  test("takes only the turns needed to save, restore, or rebuild a page", async () => {
    const { homePath, nests } = await buildSampleHome(join(folder, "home"), { variant: "demo" });
    const { id: nestId, path: nestRoot, pageIds } = nests[0]!;
    const path = "areas/health";
    const id = pageIds[path]!;
    const file = join(nestRoot, path, "page.md");
    const startText = await readFile(file, "utf8");
    let back = true;
    const restore = () =>
      answers(
        textRestoreAction,
        { path, id, startText, startBom: false, blockEdits: [] },
        {
          homePath,
          nestId,
          folder: nestRoot,
          nestRoot,
          parser: mdastParser,
          findPage: async () => (back ? { nestRoot, path } : null),
        },
      );
    const kinds = (turns: ActionTurn[]) =>
      turns.map((turn) => (turn.kind === "alone" ? [turn.kind, turn.paths()] : turn.kind));

    const saved = await restore();
    expect(saved.result).toMatchObject({ status: "saved", path });
    expect(kinds(saved.turns)).toEqual(["together"]);

    back = false;
    await moveToTrash(nestRoot, path, { authority: "local-cli" });
    const trashed = await restore();
    expect(trashed.result).toMatchObject({ status: "restored", path, beside: false });
    expect(kinds(trashed.turns)).toEqual(["together", ["alone", []]]);

    await rm(join(nestRoot, path), { recursive: true });
    const written = await restore();
    expect(written.result).toMatchObject({ status: "restored", path, beside: false });
    expect(kinds(written.turns)).toEqual(["together", "together"]);
    expect(await readFile(file, "utf8")).toBe(startText);
  });
});

const pathsOf = (turn: ActionTurn) => turn.kind === "alone" && turn.paths();

describe("moving blocks", () => {
  const more = { nestId: "nest", parser: mdastParser };
  const source = "One\n\n# Hotel\n\nThree\n";
  const input = {
    path: "trip.md",
    revision: textRevision(source, false),
    blocks: { parent: null, from: 1, to: 2 },
  };

  test("takes one exclusive turn with no paths for either a page or a folder", async () => {
    await writeFile(join(folder, "trip.md"), source);
    await writeFile(join(folder, "lisbon.md"), "Plan\n");
    const page = await answers(moveBlocksAction, { ...input, target: "lisbon.md" }, more);
    expect(page.result).toMatchObject({ status: "moved", targets: [{ path: "lisbon.md" }] });
    expect(page.turns.map(pathsOf)).toEqual([[]]);
    expect(await readFile(join(folder, "lisbon.md"), "utf8")).toBe("Plan\n\n# Hotel\n");

    await writeFile(join(folder, "trip.md"), source);
    await answer(createFolderAction, { folder: ".", name: "places" });
    const pages = await answers(
      moveBlocksAction,
      { ...input, target: "places", newPages: "one" as const },
      { ...more, naming: { separator: "_" as const, lowercase: false } },
    );
    expect(pages.result).toMatchObject({ status: "moved", targets: [{ path: "places/Hotel" }] });
    expect(pages.turns.map(pathsOf)).toEqual([[]]);
    expect(await readFile(join(folder, "trip.md"), "utf8")).toBe("One\n\nThree\n");
  });

  test("follows the renamed source when the target takes its old path", async () => {
    await writeFile(join(folder, "old-trip.md"), source);
    await writeFile(join(folder, "trip.md"), "New\n");
    const { result } = await answers(
      moveBlocksAction,
      { ...input, target: "trip.md" },
      { ...more, currentPath: () => "old-trip.md", currentTarget: (path: string) => path },
    );
    expect(result).toMatchObject({ status: "moved", source: { path: "old-trip.md" } });
    expect(await readFile(join(folder, "trip.md"), "utf8")).toBe("New\n\n# Hotel\n");
  });

  test("reports a source change when the selection is out of date", async () => {
    const { result } = await answers(
      moveBlocksAction,
      { ...input, revision: "older", target: "lisbon.md" },
      more,
    );
    expect(result).toEqual({ status: "source-changed" });
  });
});

describe("moving items to trash and restoring them", () => {
  test("takes an exclusive turn on the item's path both when moving it to trash and when restoring it", async () => {
    await mkdir(join(folder, "box"));
    await writeFile(join(folder, "box/a.txt"), "first");
    const { result: entry, turn } = await answer(trashAddAction, { path: "box/a.txt" });
    expect(entry).toMatchObject({ path: "box/a.txt", authority: "local-cli" });
    expect(pathsOf(turn)).toEqual(["box/a.txt"]);

    const back = await answer(trashRestoreAction, { entryId: entry.id });
    expect(back.result).toMatchObject({ path: "box/a.txt", beside: false, replaced: null });
    expect(pathsOf(back.turn)).toEqual(["box/a.txt"]);

    await answer(trashAddAction, { path: "box/a.txt" });
    const byPath = await answer(trashRestoreAction, { path: "box/a.txt" });
    expect(pathsOf(byPath.turn)).toEqual(["box/a.txt"]);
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

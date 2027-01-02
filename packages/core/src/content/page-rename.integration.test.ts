import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { refreshNestCatalog } from "./catalog.js";
import { createItem } from "./create-item.js";
import { readNidoPageMetadata } from "./page-metadata.js";
import { PageRenameError, renamePage } from "./page-rename.js";
import { readTitleAndName } from "./page-title-write.js";
import { undoChange } from "./undo/undo.js";

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-page-rename-"));
  await mkdir(join(nest, ".nido"));
  await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const byCli = { authority: "local-cli" as const };
const page = (path: string) => readFile(join(nest, path, "page.md"), "utf8");
const head = async (path: string) => readTitleAndName(await page(path));
const idOf = async (path: string) => readNidoPageMetadata(await page(path))?.id;

async function refused(run: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await run;
  } catch (error) {
    if (error instanceof PageRenameError) return { code: error.code, message: error.message };
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("renaming a page by its title", () => {
  test("saves the title, renames the folder to match and keeps the ID", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const id = await idOf(path);
    const result = await renamePage(nest, path, "Trip plan", byCli);
    expect(result).toMatchObject({ path: "trip-plan", moved: true });
    expect(existsSync(join(nest, "untitled"))).toBe(false);
    expect(await head("trip-plan")).toEqual({ title: "Trip plan", name: "trip-plan" });
    expect(await idOf("trip-plan")).toBe(id);
  });

  test("writes the move's record at a version an older Nido refuses, naming the title change", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const { changeId } = await renamePage(nest, path, "Trip plan", byCli);
    const record = JSON.parse(
      await readFile(join(nest, ".nido", "audit", "transfers", `${changeId}.json`), "utf8"),
    ) as { schema: string; retitleId: string | null };
    expect(record.schema).toBe("nido.transfer-audit.v4");
    expect(record.retitleId).toMatch(/^[0-9a-f-]{36}$/u);
  });

  test("a page still called Untitled, beside another, renames normally", async () => {
    await createItem(nest, { kind: "page", folder: "." });
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    expect(path).toBe("untitled-2");
    expect(await renamePage(nest, path, "Notes", byCli)).toMatchObject({ path: "notes" });
    expect(await head("notes")).toEqual({ title: "Notes", name: "notes" });
  });

  test("keeps the numbered folder when only the title's capitalization changes", async () => {
    await createItem(nest, { kind: "page", folder: ".", name: "Garden Plan" });
    const { path } = await createItem(nest, { kind: "page", folder: ".", name: "Garden Plan" });
    expect(path).toBe("garden-plan-2");
    const cased = await renamePage(nest, path, "Garden plan", byCli);
    expect(cased).toMatchObject({ path: "garden-plan-2", moved: false });
    expect(await head("garden-plan-2")).toEqual({ title: "Garden plan", name: "garden-plan-2" });

    const { path: reserved } = await createItem(nest, { kind: "page", folder: ".", name: "CON" });
    expect(reserved).toBe("con-2");
    expect(await renamePage(nest, reserved, "Con", byCli)).toMatchObject({
      path: "con-2",
      moved: false,
    });
    expect((await head("con-2"))?.title).toBe("Con");
  });

  test("a title that makes the same name, or the name in another case, changes only the title", async () => {
    await createItem(nest, { kind: "page", folder: ".", name: "Trip plan" });
    const same = await renamePage(nest, "trip-plan", "Trip   Plan", byCli);
    expect(same).toMatchObject({ path: "trip-plan", moved: false });
    expect(await head("trip-plan")).toEqual({ title: "Trip   Plan", name: "trip-plan" });

    await mkdir(join(nest, "Notes"));
    await writeFile(join(nest, "Notes/page.md"), "# Notes\n");
    const cased = await renamePage(nest, "Notes", "notes", byCli);
    expect(cased).toMatchObject({ path: "Notes", moved: false });
    expect((await head("Notes"))?.title).toBe("notes");
  });

  test("saves a long title and renames a page created with a long title", async () => {
    const long = "A plan for the greenhouse at the bottom of the garden, with seeds and shelves";
    const { path } = await createItem(nest, { kind: "page", folder: ".", name: "Garden" });
    const longer = await renamePage(nest, path, `${long} and more`, byCli);
    expect(await head(longer.path)).toMatchObject({ title: `${long} and more` });

    const { path: made } = await createItem(nest, { kind: "page", folder: ".", name: `${long}!!` });
    expect(await head(made)).toMatchObject({ title: `${long}!!` });
    const renamed = await renamePage(nest, made, "Greenhouse", byCli);
    expect(renamed).toMatchObject({ path: "greenhouse", moved: true });
    expect(await head("greenhouse")).toEqual({ title: "Greenhouse", name: "greenhouse" });
  });

  test("a page with no nido block gets its ID first", async () => {
    await mkdir(join(nest, "plain"));
    await writeFile(join(nest, "plain/page.md"), "Text\n");
    expect(await renamePage(nest, "plain", "Garden", byCli)).toMatchObject({ path: "garden" });
    expect(await idOf("garden")).toBeDefined();
    expect(await page("garden")).toEndWith("Text\n");
  });

  test("refuses a Markdown file, a plain folder, a missing path and titles that leave no name", async () => {
    await writeFile(join(nest, "note.md"), "# Note\n");
    await mkdir(join(nest, "folder"));
    await createItem(nest, { kind: "page", folder: "." });
    expect((await refused(renamePage(nest, "note.md", "X", byCli))).code).toBe("no-title");
    expect(await readFile(join(nest, "note.md"), "utf8")).toBe("# Note\n");
    expect((await refused(renamePage(nest, "folder", "X", byCli))).code).toBe("not-a-page");
    expect((await refused(renamePage(nest, "gone", "X", byCli))).code).toBe("not-found");
    expect((await refused(renamePage(nest, "untitled", "  ", byCli))).code).toBe("empty-title");
    expect((await refused(renamePage(nest, "untitled", "?:*", byCli))).code).toBe("no-name");
    expect((await refused(renamePage(nest, "untitled", "CON", byCli))).code).toBe("reserved-name");
    expect(await head("untitled")).toEqual({ title: "Untitled", name: "untitled" });
  });

  test("restores the title and reports a conflict when a symlink blocks the move", async () => {
    await createItem(nest, { kind: "page", folder: "." });
    await symlink(join(nest, ".nido"), join(nest, "untitled/link"), "junction");
    const error = await renamePage(nest, "untitled", "Garden", byCli).then(
      () => null,
      (caught: unknown) => (caught instanceof PageRenameError ? caught : null),
    );
    expect(error?.code).toBe("move-failed");
    expect(error?.savedTitle).toBe("old");
    expect(error?.blockedPlan?.conflicts[0]?.code).toBe("source-tree-unsafe");
    expect(await head("untitled")).toEqual({ title: "Untitled", name: "untitled" });
  });

  test("follows the naming it's given", async () => {
    await createItem(nest, { kind: "page", folder: "." });
    const naming = { separator: "_", lowercase: false } as const;
    expect(await renamePage(nest, "untitled", "Trip Plan", { ...byCli, naming })).toMatchObject({
      path: "Trip_Plan",
    });
  });
});

const items = async () => (await readdir(nest)).filter((name) => !name.startsWith(".")).sort();
const newPage = async (name = "Untitled") =>
  (await createItem(nest, { kind: "page", folder: ".", name })).path;

describe("a title whose folder name is taken", () => {
  test("is saved as typed, and the folder gets the next number", async () => {
    await newPage("Kanban board");
    const other = await page("kanban-board");
    for (const path of ["kanban-board-2", "kanban-board-3"]) {
      const made = await newPage();
      const id = await idOf(made);
      expect(await renamePage(nest, made, "Kanban board", byCli)).toMatchObject({
        path,
        moved: true,
      });
      expect(await head(path)).toEqual({ title: "Kanban board", name: path });
      expect(await idOf(path)).toBe(id);
    }
    expect(await page("kanban-board")).toBe(other);
    expect(await items()).toEqual(["kanban-board", "kanban-board-2", "kanban-board-3"]);
  });

  test("is numbered beside a file and a folder too, and leaves them alone", async () => {
    await writeFile(join(nest, "notes"), "A file\n");
    await mkdir(join(nest, "notes-2"));
    await writeFile(join(nest, "notes-2/inside.txt"), "Text\n");
    expect(await renamePage(nest, await newPage(), "Notes", byCli)).toMatchObject({
      path: "notes-3",
    });
    expect(await readFile(join(nest, "notes"), "utf8")).toBe("A file\n");
    expect(await readdir(join(nest, "notes-2"))).toEqual(["inside.txt"]);
  });

  test("counts a name in another case as taken, on every disk", async () => {
    await mkdir(join(nest, "Notes"));
    await mkdir(join(nest, "NOTES-2"));
    expect(await renamePage(nest, await newPage(), "Notes", byCli)).toMatchObject({
      path: "notes-3",
    });
  });

  test("numbers inside a folder, with the separator and case it's given", async () => {
    await mkdir(join(nest, "work/Trip_Plan"), { recursive: true });
    const { path } = await createItem(nest, { kind: "page", folder: "work" });
    const naming = { separator: "_", lowercase: false } as const;
    expect(await renamePage(nest, path, "Trip Plan", { ...byCli, naming })).toMatchObject({
      path: "work/Trip_Plan_2",
    });
  });

  test("keeps a numbered name within the length limit", async () => {
    const long = "a".repeat(300);
    const taken = await newPage(long);
    const renamed = await renamePage(nest, await newPage(), long, byCli);
    expect(renamed.path).toBe(`${"a".repeat(253)}-2`);
    expect(taken).toBe("a".repeat(255));
    expect((await head(renamed.path))?.title).toBe(long);
  });

  test("a page whose folder already has the number stays where it is", async () => {
    await newPage("Trip plan");
    const path = await newPage("Trip plan");
    await renamePage(nest, path, "Trip plan 2", byCli);
    expect(await renamePage(nest, "trip-plan-2", "Trip Plan", byCli)).toMatchObject({
      path: "trip-plan-2",
      moved: false,
    });
    expect((await head("trip-plan-2"))?.title).toBe("Trip Plan");
    expect(await renamePage(nest, "trip-plan-2", "Trip plan", byCli)).toMatchObject({
      path: "trip-plan-2",
      moved: false,
    });
  });

  test("a numbered page can get another title and its old one back", async () => {
    await newPage("Notes");
    const path = await newPage("Notes");
    expect(path).toBe("notes-2");
    expect(await renamePage(nest, path, "Garden", byCli)).toMatchObject({ path: "garden" });
    expect(await renamePage(nest, "garden", "Notes", byCli)).toMatchObject({ path: "notes-2" });
    expect(await head("notes-2")).toEqual({ title: "Notes", name: "notes-2" });
  });

  test("one undo puts the title and folder back, and undoing that numbers it again", async () => {
    await newPage("Notes");
    const path = await newPage();
    const renamed = await renamePage(nest, path, "Notes", byCli);
    const undone = await undoChange(nest, renamed.changeId, byCli);
    expect(await items()).toEqual(["notes", "untitled"]);
    expect(await head("untitled")).toEqual({ title: "Untitled", name: "untitled" });
    await undoChange(nest, undone.id, byCli);
    expect(await items()).toEqual(["notes", "notes-2"]);
    expect(await head("notes-2")).toEqual({ title: "Notes", name: "notes-2" });
  });
});

describe("a folder name taken while the page is being renamed", () => {
  const taken = () => join(nest, "notes");

  async function renameWhileTaken() {
    const path = await newPage();
    const id = await idOf(path);
    const renamed = await renamePage(nest, path, "Notes", byCli);
    expect(renamed).toMatchObject({ path: "notes-2", moved: true });
    expect(await head("notes-2")).toEqual({ title: "Notes", name: "notes-2" });
    expect(await idOf("notes-2")).toBe(id);
    expect(await readFile(taken(), "utf8")).toBe("Someone else's\n");
    expect(await items()).toEqual(["notes", "notes-2"]);
    expect(await readdir(join(nest, ".nido/transfers")).catch(() => [])).toEqual([]);
    // Undo goes back to the title before the first try.
    await undoChange(nest, renamed.changeId, byCli);
    expect(await head("untitled")).toEqual({ title: "Untitled", name: "untitled" });
  }

  test("as the move is planned: takes the next number", async () => {
    const stat = nodeFileSystem.stat;
    let looks = 0;
    const spy = spyOn(nodeFileSystem, "stat").mockImplementation(async (path) => {
      if (path === taken() && (looks += 1) === 1) await writeFile(path, "Someone else's\n");
      return stat(path);
    });
    try {
      await renameWhileTaken();
      expect(looks).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });

  test("after the plan: takes the next number", async () => {
    const stat = nodeFileSystem.stat;
    let looks = 0;
    const spy = spyOn(nodeFileSystem, "stat").mockImplementation(async (path) => {
      const found = await stat(path);
      if (path === taken() && (looks += 1) === 1) await writeFile(path, "Someone else's\n");
      return found;
    });
    try {
      await renameWhileTaken();
      expect(looks).toBeGreaterThan(1);
    } finally {
      spy.mockRestore();
    }
  });

  test("as the folder is made: takes the next number", async () => {
    const mkdirExclusive = nodeFileSystem.mkdirExclusive;
    let made = 0;
    const spy = spyOn(nodeFileSystem, "mkdirExclusive").mockImplementation(async (path) => {
      if (path === taken() && (made += 1) === 1) await writeFile(path, "Someone else's\n");
      return mkdirExclusive(path);
    });
    try {
      await renameWhileTaken();
      expect(made).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("undoing a rename", () => {
  test("one undo moves the folder back and puts the title and name back", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const id = await idOf(path);
    const renamed = await renamePage(nest, path, "Trip plan", byCli);
    await undoChange(nest, renamed.changeId, byCli);
    expect(existsSync(join(nest, "trip-plan"))).toBe(false);
    expect(await head("untitled")).toEqual({ title: "Untitled", name: "untitled" });
    expect(await idOf("untitled")).toBe(id);
  });

  test("undoing the undo renames it again", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const renamed = await renamePage(nest, path, "Trip plan", byCli);
    const undone = await undoChange(nest, renamed.changeId, byCli);
    await undoChange(nest, undone.id, byCli);
    expect(existsSync(join(nest, "untitled"))).toBe(false);
    expect(await head("trip-plan")).toEqual({ title: "Trip plan", name: "trip-plan" });
  });

  test("a title-only rename is undone too", async () => {
    await createItem(nest, { kind: "page", folder: ".", name: "Trip plan" });
    const renamed = await renamePage(nest, "trip-plan", "Trip Plan", byCli);
    await undoChange(nest, renamed.changeId, byCli);
    expect(await head("trip-plan")).toEqual({ title: "Trip plan", name: "trip-plan" });
  });

  test("an undo is refused once the title was changed again", async () => {
    await createItem(nest, { kind: "page", folder: ".", name: "Trip plan" });
    const first = await renamePage(nest, "trip-plan", "Trip Plan", byCli);
    await renamePage(nest, "trip-plan", "TRIP PLAN", byCli);
    await expect(undoChange(nest, first.changeId, byCli)).rejects.toThrow("has changed");
  });

  test("the page's text, typed after the rename, stays when the rename is undone", async () => {
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const renamed = await renamePage(nest, path, "Trip plan", byCli);
    const text = await page("trip-plan");
    await writeFile(join(nest, "trip-plan/page.md"), `${text}More text\n`);
    // The folder changed since the move, so the move isn't undone over it.
    await expect(undoChange(nest, renamed.changeId, byCli)).rejects.toThrow("has changed");
    expect(await page("trip-plan")).toEndWith("More text\n");
  });
});

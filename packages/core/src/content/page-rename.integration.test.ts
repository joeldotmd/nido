import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  test("a taken name is refused with its reason, never numbered, and nothing changes", async () => {
    await createItem(nest, { kind: "page", folder: ".", name: "Notes" });
    const { path } = await createItem(nest, { kind: "page", folder: "." });
    const before = await page(path);
    expect(await refused(renamePage(nest, path, "Notes", byCli))).toEqual({
      code: "name-taken",
      message: "Unable to rename `untitled`: an item named `notes` already exists in this folder",
    });
    expect(await page(path)).toBe(before);
    expect((await readdir(nest)).filter((name) => !name.startsWith(".")).sort()).toEqual([
      "notes",
      "untitled",
    ]);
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

  test("rejects renaming “Trip plan 2” to “Trip Plan” when `trip-plan` is taken", async () => {
    await createItem(nest, { kind: "page", folder: ".", name: "Trip plan" });
    const { path } = await createItem(nest, { kind: "page", folder: ".", name: "Trip plan" });
    await renamePage(nest, path, "Trip plan 2", byCli);
    expect(await head("trip-plan-2")).toMatchObject({ title: "Trip plan 2" });
    expect((await refused(renamePage(nest, "trip-plan-2", "Trip Plan", byCli))).code).toBe(
      "name-taken",
    );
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

  test("follows the naming it's given", async () => {
    await createItem(nest, { kind: "page", folder: "." });
    const naming = { separator: "_", lowercase: false } as const;
    expect(await renamePage(nest, "untitled", "Trip Plan", { ...byCli, naming })).toMatchObject({
      path: "Trip_Plan",
    });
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

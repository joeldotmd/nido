import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCreateFilesystemCommand } from "./content-filesystem.js";
import { runCreateChildPageCommand, runCreatePageCommand } from "./content-page.js";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-cli-create-page-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type Deps = Omit<Parameters<typeof runCreatePageCommand>[1], "create">;

async function run(
  command: (deps: Deps) => Promise<boolean>,
): Promise<{ ok: boolean; errors: string[] }> {
  const errors: string[] = [];
  const ok = await command({
    rootPath: root,
    print: () => {},
    printError: (line) => errors.push(line),
    iconMode: "ascii",
  });
  return { ok, errors };
}

const createPage = (input: string) => run((deps) => runCreatePageCommand(input, deps));

describe("nido create page", () => {
  test("names the Page's folder from the title and saves the title as typed", async () => {
    expect((await createPage("Kanban Board")).ok).toBe(true);
    const page = await readFile(join(root, "kanban-board/page.md"), "utf8");
    expect(page).toContain("title: Kanban Board");
    expect(page).toContain("name: kanban-board");
  });

  test("running it again numbers the name and keeps the title", async () => {
    await createPage("Kanban Board");
    expect((await createPage("Kanban Board")).ok).toBe(true);
    const page = await readFile(join(root, "kanban-board-2/page.md"), "utf8");
    expect(page).toContain("title: Kanban Board");
    expect(page).toContain("name: kanban-board-2");
  });

  test("the parts before the last slash are the folder it goes in", async () => {
    await mkdir(join(root, "Docs"));
    expect((await createPage("Docs/Meeting Notes")).ok).toBe(true);
    expect(await readFile(join(root, "Docs/meeting-notes/page.md"), "utf8")).toContain(
      "title: Meeting Notes",
    );
  });

  test("refuses a title that leaves no name", async () => {
    const result = await createPage("docs/");
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toContain("the folder name would be empty");
  });

  test("names the missing parent folder for both pages and child pages", async () => {
    const missing = ["[!] Unable to create: the folder `trips/rome` doesn't exist"];
    expect((await createPage("trips/rome/Day 1")).errors).toEqual(missing);
    const child = await run((deps) => runCreateChildPageCommand("trips/rome", "Day 1", deps));
    expect(child.errors).toEqual(missing);
  });

  test("reports when the parent is a file and leaves it unchanged", async () => {
    await writeFile(join(root, "notes.md"), "notes");
    const file = ["[!] Unable to create in `notes.md`: it's a file"];
    expect((await createPage("notes.md/Trip")).errors).toEqual(file);
    const folder = await run((deps) => runCreateFilesystemCommand("container", "notes.md/x", deps));
    expect(folder.errors).toEqual(file);
    expect(await readFile(join(root, "notes.md"), "utf8")).toBe("notes");
  });

  test("reports paths outside the root or through symlinks as path errors", async () => {
    await mkdir(join(root, "real"));
    await symlink(join(root, "real"), join(root, "linked"), "junction");
    expect((await createPage("../Rome")).errors).toEqual([
      '[!] Create page failed: Path escapes content root: ".."',
    ]);
    expect((await createPage("linked/Rome")).errors).toEqual([
      '[!] Create page failed: Content mutation path traverses a symlink ancestor: "linked/rome"',
    ]);
  });

  test("converts a Markdown file to a folder before creating a child page", async () => {
    await writeFile(join(root, "trip.md"), "Plans\n");
    const child = await run((deps) => runCreateChildPageCommand("trip.md", "Day 1", deps));
    expect(child).toEqual({ ok: true, errors: [] });
    expect(await readFile(join(root, "trip/page.md"), "utf8")).toBe("Plans\n");
    expect(await readFile(join(root, "trip/day-1/page.md"), "utf8")).toContain("title: Day 1");
  });
});

describe("nido create folder, file, and markdown", () => {
  const create = (kind: "container" | "file" | "markdown", path: string) =>
    run((deps) => runCreateFilesystemCommand(kind, path, deps));

  test("reports a taken name and leaves the existing file unchanged", async () => {
    await writeFile(join(root, "notes.md"), "notes");
    const taken = ["[!] Unable to create `notes.md`: the name is taken"];
    expect((await create("container", "notes.md")).errors).toEqual(taken);
    expect((await create("file", "notes.md")).errors).toEqual(taken);
    expect((await create("markdown", "notes")).errors).toEqual(taken);
    expect(await readFile(join(root, "notes.md"), "utf8")).toBe("notes");
  });

  test("accepts a trailing slash for folders and preserves file and Markdown errors", async () => {
    expect((await create("container", "photos/")).ok).toBe(true);
    expect((await create("file", "photos/")).errors).toEqual([
      '[!] Create file failed: File creation requires a file name: "photos/"',
    ]);
    expect((await create("markdown", "photos/a.txt")).errors).toEqual([
      '[!] Create markdown failed: Markdown path must end in .md or .markdown: "photos/a.txt"',
    ]);
  });

  // Windows treats backslashes as path separators.
  test.skipIf(process.platform === "win32")("allows a backslash in a file name", async () => {
    expect((await create("file", "a\\b")).ok).toBe(true);
    expect(await readFile(join(root, "a\\b"), "utf8")).toBe("");
  });
});

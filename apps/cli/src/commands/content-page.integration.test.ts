import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCreatePageCommand } from "./content-page.js";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-cli-create-page-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function createPage(input: string): Promise<{ ok: boolean; errors: string[] }> {
  const errors: string[] = [];
  const ok = await runCreatePageCommand(input, {
    rootPath: root,
    print: () => {},
    printError: (line) => errors.push(line),
    iconMode: "ascii",
  });
  return { ok, errors };
}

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
});

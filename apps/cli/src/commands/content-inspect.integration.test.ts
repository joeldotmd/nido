import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureCliColor } from "../ui/style.js";
import { runContentInspectCommand } from "./content-inspect.js";

let root = "";

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-inspect-"));
  await mkdir(join(root, "trip-plan"));
  await writeFile(join(root, "trip-plan", "page.md"), "Day one\n");
  await mkdir(join(root, "kanban"));
  await writeFile(join(root, "kanban", "page.md"), "---\ntitle: Team Board\n---\n\nCards\n");
  await writeFile(join(root, "notes.md"), "---\ntitle: Meeting Notes\n---\n\nText\n");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function inspect(path: string): Promise<string[]> {
  const out: string[] = [];
  const ok = await runContentInspectCommand(path, {
    rootPath: root,
    print: (line) => out.push(line),
    printError: (line) => out.push(line),
    platform: "linux",
    iconMode: "none",
    mediaDetails: async () => ({}),
  });
  expect(ok).toBe(true);
  return out;
}

async function heading(path: string): Promise<string | undefined> {
  return (await inspect(path))[0];
}

// Permissions don't stop the owner reading on Windows, nor root anywhere.
const permissionsApply = process.platform !== "win32" && process.getuid?.() !== 0;

describe("nido inspect", () => {
  test("heads a Nido Page with its saved title, or one made from its name", async () => {
    expect(await heading("kanban")).toBe("Team Board");
    // A Page folder's page.md is inspected as its Page.
    expect(await heading("kanban/page.md")).toBe("Team Board");
    expect(await heading("trip-plan")).toBe("Trip Plan");
  });

  test("heads a Markdown file outside a Collection with its name, even with a title", async () => {
    expect(await heading("notes.md")).toBe("notes.md");
  });

  test("heads a Markdown file in a Collection's folder with its title, as a page folder", async () => {
    await mkdir(join(root, "tasks"));
    await writeFile(
      join(root, "tasks", "page.md"),
      "---\nnido:\n  schema: nido.page.v1\n  collection: {}\n---\n",
    );
    await writeFile(join(root, "tasks", "fix-login.md"), "---\ntitle: Sign in bug\n---\nText\n");
    await writeFile(join(root, "tasks", "write-the-docs.md"), "Text\n");
    await writeFile(join(root, "tasks", "notes.txt"), "Text\n");
    expect(await heading("tasks/fix-login.md")).toBe("Sign in bug");
    expect(await heading("tasks/write-the-docs.md")).toBe("Write The Docs");
    expect(await heading("tasks/notes.txt")).toBe("notes.txt");
  });

  test.if(permissionsApply)(
    "heads a Page whose page.md can't be read with its name, and still shows its details",
    async () => {
      await chmod(join(root, "kanban", "page.md"), 0o000);
      try {
        const out = await inspect("kanban");
        expect(out[0]).toBe("kanban");
        expect(out).toContain("Path:           kanban");
        expect(out).toContain("Page path:      kanban/page.md");
      } finally {
        await chmod(join(root, "kanban", "page.md"), 0o644);
      }
    },
  );
});

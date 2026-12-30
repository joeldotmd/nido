import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { contentView, type ViewFlags } from "./content-view.js";
import { runFindCommand } from "./find.js";

let root = "";
let homePath = "";
let nestPath = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-find-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  homePath = home.homePath;
  nestPath = home.nests[0]!.path;
  // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function saveSettings(settings: Record<string, unknown>) {
  await mkdir(join(homePath, ".nido", "settings"), { recursive: true });
  await writeFile(
    join(homePath, ".nido", "settings", "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
}

/** Saves `title:` in a Page file's frontmatter, adding the frontmatter when it has none. */
async function saveTitle(pagePath: string, title: string) {
  const file = join(nestPath, pagePath);
  const text = await readFile(file, "utf8");
  await writeFile(
    file,
    text.startsWith("---\n")
      ? `---\ntitle: ${title}\n${text.slice(4)}`
      : `---\ntitle: ${title}\n---\n\n${text}`,
  );
}

async function find(name: string, flags: ViewFlags = {}, rootPath = nestPath) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runFindCommand(name, {
    rootPath,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    // A folder's type reads "Folder" on Windows and "Directory" elsewhere.
    platform: "linux",
    iconMode: "ascii",
    view: (nestRoot) => contentView(nestRoot, flags, env),
  });
  return { ok, out, err };
}

// Columns are two spaces or more apart; a title can have single spaces in it.
const paths = (lines: string[]) => lines.map((line) => line.split(/\s{2,}/)[2]);

describe("nido find", () => {
  test("finds names across the Nest from any folder, ignoring case, each with its path", async () => {
    const { ok, out } = await find("NOTES", {}, join(nestPath, "areas"));
    expect(ok).toBe(true);
    expect(out).toEqual([
      "[P]  Notes      areas/notes                     (Page)",
      "[D]  notes      projects/general-project/notes  (Directory)",
      "[P]  Notes      resources/notes                 (Page)",
      "[F]  notes.log  inbox/notes.log                 (File)",
      "[F]  notes.txt  resources/samples/notes.txt     (File)",
    ]);
    expect((await find("zzz")).out).toEqual(["No matches."]);
  });

  test("gives Projects the Project icon, with the titles still in line", async () => {
    const { out } = await find("project");
    expect(out.some((line) => line.startsWith("[PJ]  General Project "))).toBe(true);
    expect(out.some((line) => line.startsWith("[D]   "))).toBe(true);
    // Every title starts in the same column, after the widest icon (`[PJ]`) and two spaces.
    expect(out.every((line) => line.slice(4, 6) === "  " && line.charAt(6) !== " ")).toBe(true);
  });

  test("shows a page's saved title, and a Markdown file's name outside a Collection even with a title", async () => {
    await saveTitle("areas/notes/page.md", "Reading List");
    await writeFile(join(nestPath, "inbox", "notes-draft.md"), "---\ntitle: Draft\n---\n\nText\n");
    const { out } = await find("notes", { types: ["page"] });
    expect(out).toEqual([
      "[P]  Reading List    areas/notes           (Page)",
      "[P]  Notes           resources/notes       (Page)",
      "[P]  notes-draft.md  inbox/notes-draft.md  (Page)",
    ]);
  });

  test("follows the hidden-file flags and explorer.sortOrder", async () => {
    expect(paths((await find("project")).out)).not.toContain(".archive/old-project");
    expect(paths((await find("project", { showHidden: true })).out)).toContain(
      ".archive/old-project",
    );
    expect(paths((await find("notes", { hide: ["resources"] })).out)).toEqual([
      "areas/notes",
      "projects/general-project/notes",
      "inbox/notes.log",
    ]);

    await saveSettings({
      "explorer.sortOrder": { by: "name", direction: "ascending", folders: "last" },
    });
    expect(paths((await find("notes")).out)).toEqual([
      "inbox/notes.log",
      "resources/samples/notes.txt",
      "areas/notes",
      "projects/general-project/notes",
      "resources/notes",
    ]);
  });

  test("finds only the types asked for, with the hidden-file flags and sort order", async () => {
    expect((await find("notes", { types: ["page", "file"] })).out).toEqual([
      "[P]  Notes      areas/notes                  (Page)",
      "[P]  Notes      resources/notes              (Page)",
      "[F]  notes.log  inbox/notes.log              (File)",
      "[F]  notes.txt  resources/samples/notes.txt  (File)",
    ]);
    expect(paths((await find("notes", { types: ["file"], hide: ["inbox"] })).out)).toEqual([
      "resources/samples/notes.txt",
    ]);
    expect(paths((await find("project", { types: ["project"], showHidden: true })).out)).toEqual(
      expect.arrayContaining(["projects/general-project", ".archive/old-project"]),
    );

    await saveSettings({
      "explorer.sortOrder": { by: "name", direction: "ascending", folders: "last" },
    });
    expect(paths((await find("notes", { types: ["folder", "file"] })).out)).toEqual([
      "inbox/notes.log",
      "resources/samples/notes.txt",
      "projects/general-project/notes",
    ]);
  });

  test("searches the current folder outside a Nest", async () => {
    const outside = join(root, "outside");
    await mkdir(join(outside, "drafts"), { recursive: true });
    await writeFile(join(outside, "drafts", "Notes.txt"), "");
    expect(await find("notes", {}, outside)).toEqual({
      ok: true,
      out: ["[F]  Notes.txt  drafts/Notes.txt  (File)"],
      err: [],
    });
  });
});

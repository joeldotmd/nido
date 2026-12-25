import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { temporaryLocatorEnv, useTemporaryHome, writeGitRepository } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { runContentListCommand } from "./content-list.js";
import { runContentTreeCommand } from "./content-tree.js";
import { contentView, type HiddenFlags } from "./content-view.js";

const DIM = "\u001B[2m";

let root = "";
let nest = "";
let homePath = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-tree-"));
  nest = join(root, "nest");
  homePath = join(root, "home");
  await mkdir(join(homePath, ".nido"), { recursive: true });
  await writeFile(join(homePath, ".nido", "home.json"), "{}\n");
  // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), homePath);

  await writeGitRepository(nest);
  await mkdir(join(nest, "build"));
  await mkdir(join(nest, "notes"));
  await writeFile(join(nest, ".gitignore"), "build/\n");
  await writeFile(join(nest, ".env"), "TOKEN=x\n");
  await writeFile(join(nest, "build", "out.js"), "x");
  await writeFile(join(nest, "notes", "today.md"), "# Today\n");
  await writeFile(join(nest, "a.log"), "log");
  await writeFile(join(nest, "z.txt"), "a longer file than the log");
});

afterEach(async () => {
  configureCliColor("never");
  await rm(root, { recursive: true, force: true });
});

async function saveSettings(settings: Record<string, unknown>) {
  await mkdir(join(homePath, ".nido", "settings"), { recursive: true });
  await writeFile(
    join(homePath, ".nido", "settings", "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
}

async function tree(flags: HiddenFlags = {}, rootPath = nest) {
  const out: string[] = [];
  const err: string[] = [];
  await runContentTreeCommand(".", {
    rootPath,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    iconMode: "none",
    view: () => contentView(rootPath, flags, env),
  });
  return { out, err };
}

async function list(flags: HiddenFlags = {}, rootPath = nest) {
  const out: string[] = [];
  const err: string[] = [];
  const warnings: string[] = [];
  await runContentListCommand(".", {
    rootPath,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    iconMode: "none",
    view: () => contentView(rootPath, flags, env, (message) => warnings.push(message)),
  });
  return { out, err, warnings };
}

// The names in printed order, without the tree guides, spacer rows or type labels.
function names(lines: string[]): string[] {
  return lines
    .map((line) => line.replace(/^[\s|`-]*/, "").split(" ")[0] ?? "")
    .filter((name) => name !== "");
}

describe("nido list and tree with the hidden-file and sort settings", () => {
  test("by default: folders first, dotfiles hidden, Git-ignored items shown and labeled", async () => {
    const { out } = await list();
    expect(names(out)).toEqual(["build", "notes", "a.log", "z.txt"]);
    expect(out[0]).toContain("Ignored");

    const shown = await tree();
    expect(names(shown.out).slice(0, 6)).toEqual([
      ".",
      "build",
      "notes",
      "today.md",
      "a.log",
      "z.txt",
    ]);
    expect(shown.out[1]).toContain("Ignored");
  });

  test("dims Git-ignored and revealed rows", async () => {
    configureCliColor("always");
    const { out } = await list({ showHidden: true });
    const row = (name: string) => out.find((line) => line.includes(name)) ?? "";
    expect(row("build")).toStartWith(DIM);
    expect(row(".env")).toStartWith(DIM);
    expect(row("notes")).not.toStartWith(DIM);

    // The guide and type label are always dim; the name is dim only on these rows.
    const shown = await tree({ showHidden: true });
    expect(shown.out.find((line) => line.includes("build"))).toContain(`${DIM}build`);
    expect(shown.out.find((line) => line.includes(".env"))).toContain(`${DIM}.env`);
    expect(shown.out.find((line) => line.includes("notes"))).not.toContain(`${DIM}notes`);
  });

  test("each flag changes what is hidden for this command only", async () => {
    expect(names((await list({ hideDotfiles: false })).out)).toContain(".env");
    expect(names((await list({ hideGitIgnored: true })).out)).not.toContain("build");
    expect(names((await list({ hide: ["*.log"] })).out)).toEqual(["build", "notes", "z.txt"]);
    expect(names((await list({ showHidden: true })).out)).toEqual(
      expect.arrayContaining([".env", ".gitignore", ".git"]),
    );
    expect(names((await tree({ hide: ["notes/today.md"] })).out)).not.toContain("today.md");
  });

  test("follows settings.json, its [cli] block and the sort order, with flags over them", async () => {
    await saveSettings({
      "files.hide": ["notes"],
      "explorer.sortOrder": { by: "size", direction: "descending", folders: "last" },
      "[web]": { "files.hideGitIgnored": false },
      "[cli]": { "files.hideGitIgnored": true, "files.hideDotfiles": false },
    });
    expect(names((await list({ hideDotfiles: true })).out)).toEqual(["z.txt", "a.log"]);
    expect(names((await list()).out)).toEqual(["z.txt", ".env", ".gitignore", "a.log"]);
    const shown = await tree();
    expect(names(shown.out.slice(0, 5))).toEqual([".", "z.txt", ".env", ".gitignore", "a.log"]);
    expect(shown.out).toContain("1 ignored entry hidden by Git rules.");
    expect(
      names((await list({ hideDotfiles: true, hideGitIgnored: false, hide: ["*.log"] })).out),
    ).toEqual(["z.txt", "build"]);
  });

  test("matches saved patterns against Nest-relative paths when run from a subfolder", async () => {
    await mkdir(join(nest, ".nido"));
    await writeFile(join(nest, ".nido", "nest.json"), "{}\n");
    await mkdir(join(nest, "notes", "drafts"));
    await mkdir(join(nest, "notes", "notes"));
    await saveSettings({ "files.hide": ["notes/drafts", "notes"] });

    const notes = join(nest, "notes");
    // `notes` names the Nest's notes folder, not `notes/notes`, which shows.
    expect(names((await list({}, notes)).out)).toEqual(["notes", "today.md"]);
    expect(names((await tree({}, notes)).out)).toEqual([".", "notes", "today.md"]);
  });

  test("says the saved Home can't be found, then uses the defaults", async () => {
    await rm(homePath, { recursive: true });
    const { out, warnings } = await list();
    expect(names(out)).toEqual(["build", "notes", "a.log", "z.txt"]);
    expect(warnings).toEqual([
      `Unable to find your Home at \`${homePath}\`. If it's on a drive, connect it and try again. If you moved it, run \`nido home use <path>\`.`,
    ]);
  });

  test("says when settings.json can't be used, then uses the defaults", async () => {
    await saveSettings({});
    await writeFile(join(homePath, ".nido", "settings", "settings.json"), "{ not json");
    const { out, warnings } = await list();
    expect(names(out)).toEqual(["build", "notes", "a.log", "z.txt"]);
    expect(warnings).toEqual([
      "Unable to use settings.json: unexpected character on line 1, column 3. Run `nido settings validate` to check it.",
    ]);
  });

  test("says when a setting's value can't be used, which falls back to its default", async () => {
    await saveSettings({ "files.hide": 5 });
    const { warnings } = await list();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toStartWith("Unable to use settings.json: ");
  });

  test("warns about nothing when the Home is there", async () => {
    expect((await list()).warnings).toEqual([]);
  });

  test("refuses a bad --hide pattern", async () => {
    const { out, err } = await list({ hide: ["/build"] });
    expect(out).toEqual([]);
    expect(err[0]).toContain('Content list failed: --hide: Pattern "/build"');
  });
});

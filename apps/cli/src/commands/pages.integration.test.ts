import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { contentView, type HiddenFlags, type PagesOnlyFlag } from "./content-view.js";
import { runPagesCommand } from "./pages.js";

let root = "";
let homePath = "";
let nestPath = "";
let env: Record<string, string> = {};

// `nido pages` only reads, so the tests share one sample Home. Building it takes seconds on a busy
// Windows runner; the hook's own limit is 15s.
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-cli-pages-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  homePath = home.homePath;
  nestPath = home.nests[0]!.path;
  // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
}, 15_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  configureCliColor("never");
});

afterEach(async () => {
  await rm(join(homePath, ".nido", "settings", "settings.json"), { force: true });
});

async function saveSettings(settings: Record<string, unknown>) {
  await mkdir(join(homePath, ".nido", "settings"), { recursive: true });
  await writeFile(
    join(homePath, ".nido", "settings", "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
}

const headings = (lines: string[]) =>
  lines.filter((line, index) => line !== "" && (index === 0 || lines[index - 1] === ""));

async function pages(flags: HiddenFlags & PagesOnlyFlag = {}, rootPath = nestPath) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runPagesCommand({
    rootPath,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    iconMode: "ascii",
    view: (nestRoot) => contentView(nestRoot, flags, env),
    pagesOnly: flags.pagesOnly,
  });
  return { ok, out, err };
}

/** Writes a Collection with a one-file item and a folder page with a plain Markdown file, runs
 * `check`, then takes them away, since the tests share one Home. */
async function withCollection(nestPath: string, check: () => Promise<void>) {
  const chores = join(nestPath, "projects", "chores");
  const trip = join(nestPath, "projects", "trip");
  await mkdir(chores);
  await writeFile(
    join(chores, "page.md"),
    "---\ntitle: Chores\nnido:\n  schema: nido.page.v1\n  collection:\n    fields: {}\n---\n",
  );
  await writeFile(join(chores, "sweep-the-hall.md"), "Sweep.\n");
  await mkdir(trip);
  await writeFile(join(trip, "page.md"), "---\ntitle: Trip\n---\n");
  await writeFile(join(trip, "packing-list.md"), "Socks.\n");
  try {
    await check();
  } finally {
    await rm(chores, { recursive: true });
    await rm(trip, { recursive: true });
  }
}

describe("nido pages", () => {
  test("lists the Pages by folder, each followed by the Pages inside it, from any folder", async () => {
    const { ok, out } = await pages();
    expect(ok).toBe(true);
    expect(headings(out)).toEqual(["areas", "code/app", "inbox", "projects", "resources"]);
    // A Nido Page shows its title, and a plain Markdown file its name.
    expect(out.slice(0, 3)).toEqual([
      "areas",
      "[P]   Health            areas/health                                       (Page)",
      "[P]   Notes             areas/notes                                        (Page)",
    ]);
    const project =
      "[PJ]  General Project   projects/general-project                           (Project)";
    expect(out).toContain(project);
    expect(
      out.indexOf(
        "[P]   kanban.md         projects/general-project/planning/kanban.md        (Page)",
      ),
    ).toBe(out.indexOf(project) + 1);
    expect((await pages({}, join(nestPath, "areas", "health"))).out).toEqual(out);
  });

  test("follows the hidden-file flags and pages.sortOrder", async () => {
    const peek = (await pages({ showHidden: true })).out;
    expect(headings(peek)[0]).toBe(".archive");
    expect(peek[1]).toStartWith("[PJ]  Old Project ");
    expect(headings((await pages({ hide: ["code", "inbox"] })).out)).toEqual([
      "areas",
      "projects",
      "resources",
    ]);

    const ascending = headings((await pages()).out);
    await saveSettings({
      "explorer.sortOrder": { by: "name", direction: "ascending", folders: "first" },
      "pages.sortOrder": { by: "name", direction: "descending" },
    });
    const descending = (await pages()).out;
    // The folder headings follow the order too, and so do the Pages under each.
    expect(headings(descending)).toEqual([...ascending].reverse());
    const areas = descending.indexOf(headings(descending).find((line) => line === "areas")!);
    expect(descending.slice(areas + 1, areas + 3).map((line) => line.split(/\s{2,}/)[2])).toEqual([
      "areas/notes",
      "areas/health",
    ]);
  });

  test("with --pages-only, lists the Nido Pages and leaves out plain Markdown files", async () => {
    const { ok, out } = await pages({ pagesOnly: true });
    expect(ok).toBe(true);
    expect(headings(out)).toEqual(["areas", "projects", "resources"]);
    expect(out.slice(4, 8)).toEqual([
      "projects",
      "[PJ]  General Project   projects/general-project    (Project)",
      "[PJ]  Software Project  projects/software-project   (Project)",
      "",
    ]);
    expect(out.some((line) => line.includes(".md "))).toBe(false);
    expect((await pages({ pagesOnly: true }, join(nestPath, "areas"))).out).toEqual(out);
    // The hidden-file rules still apply to what's left.
    const peek = (await pages({ pagesOnly: true, showHidden: true })).out;
    expect(peek[1]).toStartWith("[PJ]  Old Project ");
  });

  test("with --pages-only, lists a Collection's one-file item, by its title", async () => {
    await withCollection(nestPath, async () => {
      const { out } = await pages({ pagesOnly: true });
      expect(out.some((line) => line.includes("projects/chores/sweep-the-hall.md"))).toBe(true);
      expect(out.some((line) => line.includes("Sweep The Hall"))).toBe(true);
      expect(out.some((line) => line.includes("packing-list.md"))).toBe(false);
    });
  });

  test("refuses a folder outside a Nest", async () => {
    expect(await pages({}, root)).toEqual({
      ok: false,
      out: [],
      err: ["[!] Pages failed: Current path is not inside a registered Nido Nest"],
    });
  });
});

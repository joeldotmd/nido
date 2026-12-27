import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { runContentListCommand } from "./content-list.js";
import { contentView, type PagesOnlyFlag, type ViewFlags } from "./content-view.js";

let root = "";
let nestPath = "";
let env: Record<string, string> = {};

// `nido list` only reads, so the tests share one sample Home.
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-cli-list-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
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

async function list(path: string, flags: ViewFlags & PagesOnlyFlag = {}, rootPath = nestPath) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runContentListCommand(path, {
    rootPath,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    platform: "linux",
    iconMode: "ascii",
    view: () => contentView(rootPath, flags, env),
    pagesOnly: flags.pagesOnly,
  });
  return { ok, out, err };
}

const names = (lines: string[]) => lines.map((line) => line.split(/\s+/)[1]);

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

describe("nido list --pages-only", () => {
  test("lists only the folders with a Nido Page below", async () => {
    expect(names((await list(".")).out)).toContain("inbox");
    const { ok, out } = await list(".", { pagesOnly: true });
    expect(ok).toBe(true);
    expect(names(out)).toEqual(["areas", "projects", "resources"]);
  });

  test("lists the Nido Pages in a folder and leaves out plain Markdown files", async () => {
    expect(names((await list("projects/general-project/planning")).out)).toContain("kanban.md");
    expect((await list("projects/general-project/planning", { pagesOnly: true })).out).toEqual([]);
    expect((await list("projects", { pagesOnly: true })).out).toEqual([
      "[P]  general-project   (Page)",
      "[P]  software-project  (Page)",
    ]);
  });

  test("lists a Collection's one-file items, and no other Markdown file", async () => {
    await withCollection(nestPath, async () => {
      expect(names((await list("projects/chores", { pagesOnly: true })).out)).toEqual([
        "sweep-the-hall.md",
      ]);
      expect(names((await list("projects/trip", { pagesOnly: true })).out)).toEqual([]);
    });
  });

  test("matches Nest paths from a subfolder", async () => {
    const fromProjects = await list(".", { pagesOnly: true }, join(nestPath, "projects"));
    expect(fromProjects.out).toEqual((await list("projects", { pagesOnly: true })).out);
  });

  test("works with --type and the hidden-file flags", async () => {
    expect(names((await list(".", { pagesOnly: true, types: ["folder"] })).out)).toEqual([
      "areas",
      "projects",
      "resources",
    ]);
    expect(names((await list(".", { pagesOnly: true, showHidden: true })).out)).toContain(
      ".archive",
    );
  });

  test("refuses a folder outside a Nest", async () => {
    expect(await list(".", { pagesOnly: true }, root)).toEqual({
      ok: false,
      out: [],
      err: ["[!] Content list failed: Current path is not inside a registered Nido Nest"],
    });
  });
});

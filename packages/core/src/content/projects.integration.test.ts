import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { refreshNestCatalog } from "./catalog.js";
import { readNestCatalog } from "./catalog-items.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { createProject } from "./project-lifecycle.js";
import { listProjects } from "./projects.js";

let dir = "";
let nest: SampleNest;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-projects-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  // A Project-shaped Page inside a repository's `.git` is never listed.
  const stray = join(nest.path, "code", "app", ".git", "stray-project");
  await mkdir(stray);
  await writeFile(
    join(stray, "page.md"),
    createNidoPageDocument("01900000-0000-7000-8000-0000000000ff", "", { role: "project" }),
  );
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const paths = (items: { path: string }[]) => items.map((item) => item.path);

describe("listing Projects", () => {
  test("walks the Nest when there's no catalog, with hidden Projects apart", async () => {
    const projects = await listProjects(nest.path);
    expect(paths(projects.items)).toEqual([
      "projects/general-project",
      "projects/software-project",
    ]);
    expect(projects.items[0]).toMatchObject({
      kind: "page",
      role: "project",
      id: nest.pageIds["projects/general-project"],
    });
    expect(paths(projects.hidden)).toEqual([".archive/old-project"]);
    expect(projects.hidden[0]?.hidden).toEqual({ gitIgnored: false, revealedBy: "dotfile" });
  });

  test("reads the catalog when there is one, and the files stay the authority", async () => {
    await refreshNestCatalog(nest.path, { source: "startup" });
    await rm(join(nest.path, "projects", "software-project"), { recursive: true });
    // Not in the index yet, so not listed until the catalog catches up.
    await createProject(nest.path, "projects/new-project");
    const projects = await listProjects(nest.path);
    expect(paths(projects.items)).toEqual(["projects/general-project"]);
    expect(paths(projects.hidden)).toEqual([".archive/old-project"]);
  });

  test("uses the catalog it's given, even when the index says otherwise", async () => {
    await refreshNestCatalog(nest.path, { source: "startup" });
    await createProject(nest.path, "projects/new-project");
    const catalog = await readNestCatalog(nest.path, undefined, { fresh: true });
    // The index lacks the new Project, but the catalog given has it.
    expect(paths((await listProjects(nest.path)).items)).not.toContain("projects/new-project");
    expect(paths((await listProjects(nest.path, { catalog })).items)).toContain(
      "projects/new-project",
    );
  });

  test("the peek lists hidden Projects in place", async () => {
    const projects = await listProjects(nest.path, {
      hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true },
    });
    // By name: general, old, software.
    expect(paths(projects.items)).toEqual([
      "projects/general-project",
      ".archive/old-project",
      "projects/software-project",
    ]);
    expect(projects.hidden).toEqual([]);
  });
});

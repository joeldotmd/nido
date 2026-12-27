import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { refreshNestCatalog } from "./catalog.js";
import type { PageGroup } from "./content-contract.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import { listPagesByFolder } from "./pages.js";
import { readNestCatalog } from "./catalog-items.js";
import { pageFolders } from "./page-folders.js";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-pages-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const outline = (groups: PageGroup[]) =>
  groups.map(({ groupPath, groupName, pages }) => ({
    groupPath,
    groupName,
    pages: pages.map((page) => page.path),
  }));

describe("listing Pages by folder", () => {
  test("groups Pages by folder, each Page followed by the Pages inside it", async () => {
    const groups = outline(await listPagesByFolder(nest.path));
    expect(groups.map((group) => group.groupName)).toEqual([
      "areas",
      "code/app",
      "inbox",
      "projects",
      "resources",
    ]);
    expect(groups.find((group) => group.groupPath === "areas")?.pages).toEqual([
      "areas/health",
      "areas/notes",
    ]);
    const projects = groups.find((group) => group.groupPath === "projects")?.pages ?? [];
    // A Project's Pages follow it, even in plain folders inside it.
    expect(projects.slice(0, 4)).toEqual([
      "projects/general-project",
      "projects/general-project/planning/kanban.md",
      "projects/general-project/planning/tasks.md",
      "projects/general-project/planning/timeline.md",
    ]);
    expect(projects[4]).toBe("projects/software-project");
  });

  test("names the Nest top's group by the Nest's name", async () => {
    const top = join(nest.path, "top-page.md");
    await writeFile(top, "# Top\n");
    try {
      await refreshNestCatalog(nest.path, { source: "on-demand" });
      const topGroup = (options?: { nestName: string }) =>
        listPagesByFolder(nest.path, options).then((all) =>
          all.find(({ groupPath }) => groupPath === "."),
        );
      expect((await topGroup({ nestName: "Personal" }))?.groupName).toBe("Personal");
      // Without the name, the Nest's folder stands in.
      expect((await topGroup())?.groupName).toBe("personal");
    } finally {
      await rm(top);
      await refreshNestCatalog(nest.path, { source: "on-demand" });
    }
  });

  test("leaves out Pages the rules hide, and the peek shows them dimmed", async () => {
    const shown = outline(await listPagesByFolder(nest.path));
    expect(shown.flatMap((group) => group.pages)).not.toContain(".archive/old-project");

    const peek = await listPagesByFolder(nest.path, {
      hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true },
    });
    expect(peek[0]).toMatchObject({ groupPath: ".archive", groupName: ".archive" });
    expect(peek[0]?.pages[0]).toMatchObject({
      path: ".archive/old-project",
      hidden: { gitIgnored: false, revealedBy: "dotfile" },
    });
  });

  test("sorts sibling Pages and the folder groups by the sort order", async () => {
    const ascending = await listPagesByFolder(nest.path);
    const groups = await listPagesByFolder(nest.path, {
      sortOrder: { by: "name", direction: "descending" },
    });
    expect(
      groups.find((group) => group.groupPath === "areas")?.pages.map((page) => page.path),
    ).toEqual(["areas/notes", "areas/health"]);
    // Z to A reverses the groups too, each folder still before the folders inside it.
    const top = (list: typeof groups) =>
      list.map((group) => group.groupPath).filter((path) => !path.includes("/"));
    expect(top(groups)).toEqual(top(ascending).reverse());
  });

  test("groups whose first Pages tie by size keep their folders' order", async () => {
    // Every group here opens with a Page folder, which has no size.
    for (const direction of ["ascending", "descending"] as const) {
      const bySize = await listPagesByFolder(nest.path, { sortOrder: { by: "size", direction } });
      const byName = await listPagesByFolder(nest.path, { sortOrder: { by: "name", direction } });
      const tied = (list: typeof bySize) =>
        list.filter((group) => group.pages[0]?.size === null).map((group) => group.groupPath);
      expect(tied(bySize)).toEqual(tied(byName));
    }
  });

  test("Kind can't tell Pages apart, so Z to A reverses them by name", async () => {
    const groups = await listPagesByFolder(nest.path, {
      sortOrder: { by: "kind", direction: "descending" },
    });
    expect(
      groups.find((group) => group.groupPath === "areas")?.pages.map((page) => page.path),
    ).toEqual(["areas/notes", "areas/health"]);
  });

  test("puts a group where its first Page falls when sorting by date", async () => {
    const touched = new Date("2030-01-01T00:00:00Z");
    const byName = await listPagesByFolder(nest.path);
    const last = byName.at(-1)!;
    const page = last.pages.at(-1)!;
    await utimes(join(nest.path, page.path), touched, touched);
    const groups = await listPagesByFolder(nest.path, {
      sortOrder: { by: "modified", direction: "descending" },
    });
    // The last group by name, holding the latest Page, comes first.
    expect(byName[0]?.groupPath).not.toBe(last.groupPath);
    expect(groups[0]?.groupPath).toBe(last.groupPath);
    expect(groups[0]?.pages[0]?.path).toBe(page.path);
  });

  test("lists only Nido Pages when asked, leaving out Markdown files", async () => {
    const catalog = await readNestCatalog(nest.path, undefined, { fresh: true });
    const all = outline(await listPagesByFolder(nest.path, { catalog }));
    const only = outline(
      await listPagesByFolder(nest.path, {
        catalog,
        pagesOnly: await pageFolders(nest.path, catalog),
      }),
    );
    expect(all.flatMap((group) => group.pages)).toContain("inbox/quick-note.md");
    // `inbox` and `code/app` hold only Markdown files, so their groups go.
    expect(only.map((group) => group.groupPath)).toEqual(["areas", "projects", "resources"]);
    expect(only.find((group) => group.groupPath === "projects")?.pages).toEqual([
      "projects/general-project",
      "projects/software-project",
    ]);
  });

  test("reads the catalog, and walks when the index is unreadable", async () => {
    const walked = outline(await listPagesByFolder(nest.path));
    await refreshNestCatalog(nest.path, { source: "startup" });
    expect(outline(await listPagesByFolder(nest.path))).toEqual(walked);
    await writeFile(join(nest.path, ".nido", "catalog", "index.json"), "{ half-written");
    expect(outline(await listPagesByFolder(nest.path))).toEqual(walked);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createProject,
  refreshNestCatalog,
  updateSettings,
  type NameSearchResult,
  type PageGroup,
  type ProjectList,
} from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let homePath = "";
let nestId = "";
let nestPath = "";
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-catalog-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  ({ homePath } = home);
  nestId = home.nests[0]!.id;
  nestPath = home.nests[0]!.path;
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (route: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url: `/v1/nests/${nestId}/${route}`, headers });

const paths = (items: Array<{ path: string }>) => items.map((item) => item.path);

describe("GET /v1/nests/:nestId/projects", () => {
  test("lists the Projects, with the hidden ones apart unless the peek is on", async () => {
    const response = await get("projects");
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    const projects: ProjectList = response.json();
    expect(paths(projects.items)).toEqual([
      "projects/general-project",
      "projects/software-project",
    ]);
    expect(paths(projects.hidden)).toEqual([".archive/old-project"]);

    const peek: ProjectList = (await get("projects?showHidden=true")).json();
    expect(paths(peek.items)).toContain(".archive/old-project");
    expect(peek.hidden).toEqual([]);
  });
});

describe("GET /v1/nests/:nestId/pages", () => {
  test("groups the Pages by folder, in the Pages sort order", async () => {
    const response = await get("pages");
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    const { groups }: { groups: PageGroup[] } = response.json();
    const areas = groups.find((group) => group.groupPath === "areas");
    expect(paths(areas!.pages)).toEqual(["areas/health", "areas/notes"]);

    await updateSettings(homePath, {
      set: { "pages.sortOrder": { by: "name", direction: "descending" } },
    });
    const sorted: { groups: PageGroup[] } = (await get("pages")).json();
    const sortedAreas = sorted.groups.find((group) => group.groupPath === "areas");
    expect(paths(sortedAreas!.pages)).toEqual(["areas/notes", "areas/health"]);
    // The folder groups follow the order too.
    const tops = (list: PageGroup[]) =>
      list.map((group) => group.groupPath).filter((path) => !path.includes("/"));
    expect(tops(sorted.groups)).toEqual(tops(groups).reverse());
  });

  test("with pagesOnly, leaves out Markdown files and the groups with only those", async () => {
    const pages = async (query: string) => {
      const { groups }: { groups: PageGroup[] } = (await get(`pages${query}`)).json();
      return groups.flatMap((group) => paths(group.pages));
    };
    expect(await pages("")).toContain("inbox/quick-note.md");
    expect(await pages("?pagesOnly=false")).toContain("inbox/quick-note.md");
    const only = await pages("?pagesOnly=true");
    expect(only).not.toContain("inbox/quick-note.md");
    expect(only).toEqual(expect.arrayContaining(["areas/health", "projects/general-project"]));
    expect(only.every((path) => !path.toLowerCase().endsWith(".md"))).toBe(true);
    expect((await get("pages?pagesOnly=maybe")).statusCode).toBe(400);
  });
});

/** A Collection with a one-file item, and a folder page beside it that isn't a Collection. */
async function writeCollection() {
  await mkdir(join(nestPath, "areas", "tasks"));
  await writeFile(
    join(nestPath, "areas", "tasks", "page.md"),
    "---\ntitle: Tasks\nnido:\n  schema: nido.page.v1\n  collection:\n    fields: {}\n---\n",
  );
  await writeFile(join(nestPath, "areas", "tasks", "fix-login.md"), "---\ntitle: Fix login\n---\n");
  await mkdir(join(nestPath, "areas", "trip"));
  await writeFile(join(nestPath, "areas", "trip", "page.md"), "---\ntitle: Trip\n---\n");
  await writeFile(join(nestPath, "areas", "trip", "packing-list.md"), "Socks.\n");
}

describe("a one-file item of a Collection, with pagesOnly", () => {
  test("is in the pages list and the page search; other Markdown files aren't", async () => {
    await writeCollection();
    const { groups }: { groups: PageGroup[] } = (await get("pages?pagesOnly=true")).json();
    const listed = groups.flatMap((group) => paths(group.pages));
    expect(listed).toContain("areas/tasks/fix-login.md");
    expect(listed).not.toContain("areas/trip/packing-list.md");
    const found = async (name: string) =>
      paths(
        ((await get(`items/search?name=${name}&pagesOnly=true`)).json() as NameSearchResult).items,
      );
    expect(await found("fix%20login")).toEqual(["areas/tasks/fix-login.md"]);
    expect(await found("packing")).toEqual([]);
  });
});

describe("GET /v1/nests/:nestId/items/search", () => {
  test("finds items by name with the Web app's hidden-file rules, and the peek reveals", async () => {
    const response = await get("items/search?name=note");
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    const found: NameSearchResult = response.json();
    expect(found.truncated).toBe(false);
    expect(paths(found.items)).toContain("inbox/notes.log");

    await updateSettings(homePath, { set: { "files.hide": ["**/*.log"] }, client: "web" });
    const hidden: NameSearchResult = (await get("items/search?name=note")).json();
    expect(paths(hidden.items)).not.toContain("inbox/notes.log");
    const peek: NameSearchResult = (await get("items/search?name=note&showHidden=true")).json();
    expect(paths(peek.items)).toContain("inbox/notes.log");
  });

  test("with a type, finds only items of that type; several types go comma-separated", async () => {
    const all: NameSearchResult = (await get("items/search?name=note")).json();
    const kinds = (result: NameSearchResult) => [...new Set(result.items.map((item) => item.kind))];
    expect(kinds(all).length).toBeGreaterThan(1);

    const pages: NameSearchResult = (await get("items/search?name=note&type=page")).json();
    expect(pages.items.length).toBeGreaterThan(0);
    expect(kinds(pages)).toEqual(["page"]);
    expect(paths(pages.items)).toEqual(paths(all.items.filter((item) => item.kind === "page")));

    const others: NameSearchResult = (await get("items/search?name=note&type=folder,file")).json();
    expect(kinds(others).every((kind) => kind === "container" || kind === "file")).toBe(true);
    expect(others.items.length).toBe(
      all.items.filter((item) => item.kind === "container" || item.kind === "file").length,
    );
    // `directory` is the other word for a folder, as on the command line.
    const folders: NameSearchResult = (await get("items/search?name=note&type=directory")).json();
    expect(kinds(folders).every((kind) => kind === "container")).toBe(true);
  });

  test("with pagesOnly, finds only Nido Pages and the folders with one below", async () => {
    const found = async (name: string) => {
      const response = await get(`items/search?name=${name}&pagesOnly=true`);
      expect(response.statusCode).toBe(200);
      return paths((response.json() as NameSearchResult).items);
    };
    // Not `inbox/notes.log`, `resources/samples/notes.txt` or a plain `notes` folder.
    expect(await found("notes")).toEqual(["areas/notes", "resources/notes"]);
    expect(await found("kanban")).toEqual([]);
    expect(await found("projects")).toEqual(["projects"]);
    const all: NameSearchResult = (await get("items/search?name=kanban")).json();
    expect(all.items.length).toBeGreaterThan(0);
  });

  test("returns only folders and pages stored as folders when canContain is set", async () => {
    const all: NameSearchResult = (await get("items/search?name=note")).json();
    const holders: NameSearchResult = (await get("items/search?name=note&canContain=true")).json();
    expect(holders.items.length).toBeGreaterThan(0);
    expect(paths(holders.items)).toEqual(paths(all.items.filter((item) => item.canContain)));
    expect(holders.items.length).toBeLessThan(all.items.length);
    expect((await get("items/search?name=note&canContain=maybe")).statusCode).toBe(400);
  });

  test("excludes the requested folder and its contents and rejects an empty outside parameter", async () => {
    const found = async (query: string) => {
      const response = await get(`items/search?name=notes&canContain=true${query}`);
      expect(response.statusCode).toBe(200);
      return paths((response.json() as NameSearchResult).items);
    };
    expect(await found("")).toContain("resources/notes");
    expect(await found("&outside=resources")).toEqual(
      (await found("")).filter((path) => !path.startsWith("resources/")),
    );
    expect((await get("items/search?name=notes&outside=")).statusCode).toBe(400);
  });

  test("refuses a type it doesn't know", async () => {
    for (const type of ["pages", "page,", "page,,file", "", "PAGE"]) {
      const response = await get(`items/search?name=note&type=${encodeURIComponent(type)}`);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "invalid-request" } });
    }
  });

  test("needs a name", async () => {
    for (const route of ["items/search", "items/search?name=", "items/search?name=%20%20"]) {
      const response = await get(route);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "invalid-request" } });
    }
  });
});

describe("the lists and the catalog index", () => {
  // The first catalog refresh takes seconds on Windows. In a hook, it doesn't count toward the
  // test's own time limit, and the hook's own limit is 15s.
  beforeEach(async () => {
    await refreshNestCatalog(nestPath, { source: "startup" });
  }, 15_000);

  test("show an item added from outside after the index was written, with no stream open", async () => {
    await createProject(nestPath, "projects/new-project");

    const projects: ProjectList = (await get("projects")).json();
    expect(paths(projects.items)).toContain("projects/new-project");
    const { groups }: { groups: PageGroup[] } = (await get("pages")).json();
    expect(groups.flatMap((group) => paths(group.pages))).toContain("projects/new-project");
    const found: NameSearchResult = (await get("items/search?name=new-project")).json();
    expect(paths(found.items)).toContain("projects/new-project");
  });

  test("a type keeps Pages from being pushed off the end by the other items' limit", async () => {
    // 210 files whose names start with the text, and one Page whose name only holds it: the files
    // rank first and fill the 200 the search answers with.
    await mkdir(join(nestPath, "inbox/many"));
    for (let n = 0; n < 210; n++) {
      await writeFile(join(nestPath, `inbox/many/widget-${n}.txt`), `${n}\n`);
    }
    await writeFile(join(nestPath, "inbox/zz-widget-plan.md"), "# Plan\n");
    await refreshNestCatalog(nestPath, { source: "daemon" });

    const all: NameSearchResult = (await get("items/search?name=widget")).json();
    expect(all.truncated).toBe(true);
    expect(paths(all.items)).not.toContain("inbox/zz-widget-plan.md");
    const pages: NameSearchResult = (await get("items/search?name=widget&type=page")).json();
    expect(pages).toMatchObject({ truncated: false });
    expect(paths(pages.items)).toEqual(["inbox/zz-widget-plan.md"]);
  });
});

describe("Nido Page titles", () => {
  test("every list gives a Nido Page its title, and a Markdown file none", async () => {
    await writeFile(
      join(nestPath, "resources/manual-page/page.md"),
      "---\ntitle: Team Handbook\n---\n\n# Written by hand\n",
    );
    const titles = (items: Array<{ path: string; title: string | null }>) =>
      Object.fromEntries(items.map((item) => [item.path, item.title]));

    const projects: ProjectList = (await get("projects")).json();
    expect(titles(projects.items)).toEqual({
      "projects/general-project": "General Project",
      "projects/software-project": "Software Project",
    });

    const { groups }: { groups: PageGroup[] } = (await get("pages")).json();
    expect(titles(groups.flatMap((group) => group.pages))).toMatchObject({
      "areas/notes": "Notes",
      "resources/manual-page": "Team Handbook",
      "inbox/quick-note.md": null,
    });

    const found: NameSearchResult = (await get("items/search?name=manual")).json();
    expect(titles(found.items)).toEqual({ "resources/manual-page": "Team Handbook" });

    const listing = (await get("items?path=resources")).json();
    expect(titles(listing.items)).toMatchObject({
      "resources/manual-page": "Team Handbook",
      "resources/samples": null,
    });

    const item = (await get("items/by-path?path=resources%2Fmanual-page")).json();
    expect(item).toMatchObject({ path: "resources/manual-page", title: "Team Handbook" });
  });
});

describe("errors", () => {
  test("a Nest that isn't registered is 404, and a host that isn't local is refused", async () => {
    nestId = "no-such-nest";
    for (const route of ["projects", "pages", "items/search?name=note"]) {
      const response = await get(route);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: "nest-not-found" } });
    }
    const refused = await get("projects", { host: "evil.example" });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});

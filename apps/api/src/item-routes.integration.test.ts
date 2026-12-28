import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshNestCatalog, updateSettings, type ItemListing } from "@nido/core";
import { buildSampleHome, type SampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let home: SampleHome;
let app: FastifyInstance;
let nestId = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-items-"));
  home = await buildSampleHome(dir, { variant: "demo" });
  nestId = home.nests[0]!.id;
  app = await createSignedInApp({ homePath: home.homePath });
});

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (query: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url: `/v1/nests/${nestId}/items${query}`, headers });

const names = (listing: ItemListing) => listing.items.map((item) => item.name);

describe("GET /v1/nests/:nestId/items", () => {
  test("lists a folder with its details, never giving an absolute path", async () => {
    const response = await get("?path=resources/samples");
    expect(response.statusCode).toBe(200);
    const listing: ItemListing = response.json();
    expect(listing.parent).toMatchObject({ kind: "container", path: "resources/samples" });
    expect(listing.items.find((item) => item.name === "notes.txt")).toMatchObject({
      kind: "file",
      mediaType: "text/plain",
    });
    expect(response.body).not.toContain(dir);
  });

  test("lists the Nest's top without a path, with Page IDs", async () => {
    const listing: ItemListing = (await get("")).json();
    expect(listing.parent.path).toBe(".");
    expect(listing.items.find((item) => item.path === "areas")).toBeDefined();
    const health: ItemListing = (await get("?path=areas")).json();
    expect(health.items.find((item) => item.path === "areas/health")?.id).toBe(
      home.nests[0]!.pageIds["areas/health"]!,
    );
  });

  test("with pagesOnly, lists only the Nido Pages and the folders with one below", async () => {
    // `inbox` holds only Markdown files, `code` and `archive` none.
    expect(names((await get("?pagesOnly=true")).json())).toEqual([
      "areas",
      "projects",
      "resources",
    ]);
    const resources: ItemListing = (await get("?path=resources&pagesOnly=true")).json();
    expect(names(resources)).not.toContain("samples");
    expect(names(resources)).toContain("notes");
    expect(resources.items.find((item) => item.path === "resources/notes")?.id).toBe(
      home.nests[0]!.pageIds["resources/notes"]!,
    );
    expect(names((await get("?path=inbox&pagesOnly=true")).json())).toEqual([]);
    // Without it, or with it off, the same folder lists everything.
    expect(names((await get("?path=inbox&pagesOnly=false")).json())).toContain("quick-note.md");
    // The peek still reveals the hidden Pages, and only those.
    const peek: ItemListing = (await get("?pagesOnly=true&showHidden=true")).json();
    expect(names(peek)).toEqual([".archive", "areas", "projects", "resources"]);
  });

  test("with pagesOnly, lists a Page added from outside, with no stream open", async () => {
    const plan = join(home.nests[0]!.path, "archive", "later", "plan");
    await mkdir(plan, { recursive: true });
    await writeFile(join(plan, "page.md"), "# Plan\n");
    expect(names((await get("?pagesOnly=true")).json())).toContain("archive");
    await rm(join(home.nests[0]!.path, "archive", "later"), { recursive: true });
    expect(names((await get("?pagesOnly=true")).json())).not.toContain("archive");
  });

  test("with pagesOnly, lists a Collection's one-file item and no other Markdown file", async () => {
    const root = home.nests[0]!.path;
    await mkdir(join(root, "projects", "chores"));
    await writeFile(
      join(root, "projects", "chores", "page.md"),
      "---\ntitle: Chores\nnido:\n  schema: nido.page.v1\n  collection:\n    fields: {}\n---\n",
    );
    await writeFile(join(root, "projects", "chores", "sweep.md"), "Sweep.\n");
    try {
      expect(names((await get("?path=projects/chores&pagesOnly=true")).json())).toEqual([
        "sweep.md",
      ]);
      expect(names((await get("?path=inbox&pagesOnly=true")).json())).toEqual([]);
    } finally {
      await rm(join(root, "projects", "chores"), { recursive: true });
    }
  });

  test("gives a renamed Page its ID at its new path, though the catalog index is stale", async () => {
    const before: ItemListing = (await get("?path=areas")).json();
    const id = before.items.find((item) => item.path === "areas/health")!.id;
    await refreshNestCatalog(home.nests[0]!.path, { source: "on-demand" });
    await rename(
      join(home.nests[0]!.path, "areas", "health"),
      join(home.nests[0]!.path, "areas", "fitness"),
    );
    const after: ItemListing = (await get("?path=areas")).json();
    expect(after.items.find((item) => item.path === "areas/fitness")).toMatchObject({
      id,
      issues: [],
    });
  });

  test("follows the Web app's hidden-file rules and sort order, and the peek reveals", async () => {
    await updateSettings(home.homePath, {
      set: { "explorer.sortOrder": { by: "size", direction: "descending", folders: "mixed" } },
    });
    await updateSettings(home.homePath, { client: "cli", set: { "files.hideDotfiles": false } });
    await updateSettings(home.homePath, { client: "web", set: { "files.hide": ["**/*.png"] } });

    const listing: ItemListing = (await get("?path=resources/samples")).json();
    expect(names(listing)).not.toContain(".env");
    expect(names(listing)).not.toContain("sample.png");
    const sizes = listing.items.map((item) => item.size ?? 0);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));

    const peek: ItemListing = (await get("?path=resources/samples&showHidden=true")).json();
    expect(names(peek)).toEqual(expect.arrayContaining([".env", "sample.png"]));
    expect(peek.hiddenCount).toBe(0);
  });

  test("lists inside .nido and .git only with the peek, with no IDs", async () => {
    for (const path of [".nido", "code/app/.git"]) {
      const closed = await get(`?path=${path}`);
      expect(closed.statusCode).toBe(404);
      expect(closed.json()).toMatchObject({ error: { code: "not-found" } });

      const open = await get(`?path=${path}&showHidden=true`);
      expect(open.statusCode).toBe(200);
      const listing: ItemListing = open.json();
      expect(listing.items.length).toBeGreaterThan(0);
      expect([listing.parent, ...listing.items].every((item) => item.id === null)).toBe(true);
      expect(open.body).not.toContain(dir);
    }
  });

  test("answers each error with its code", async () => {
    const cases: [string, number, string][] = [
      ["?path=missing", 404, "not-found"],
      ["?path=inbox/quick-note.md", 400, "not-traversable"],
      ["?path=../outside", 400, "outside-root"],
      ["?showHidden=maybe", 400, "invalid-request"],
      ["?path=", 400, "invalid-request"],
      ["?pagesOnly=maybe", 400, "invalid-request"],
      // A trashed folder can't be listed Pages only.
      ["?entry=some-entry&pagesOnly=true", 400, "invalid-request"],
    ];
    for (const [query, status, code] of cases) {
      const response = await get(query);
      expect([response.statusCode, response.json().error.code]).toEqual([status, code]);
      expect(response.body).not.toContain(dir);
    }
    const unregistered = await app.inject({ method: "GET", url: "/v1/nests/unknown/items" });
    expect(unregistered.statusCode).toBe(404);
    expect(unregistered.json()).toMatchObject({ error: { code: "nest-not-found" } });
  });

  test("refuses a host that isn't local", async () => {
    const response = await get("", { host: "evil.example" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});

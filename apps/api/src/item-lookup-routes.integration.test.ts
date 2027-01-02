import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createId,
  createNidoPageDocument,
  createPageHeadCache,
  moveToTrash,
  refreshNestCatalog,
  updateSettings,
  type ApiErrorBody,
  type EnsuredItemId,
  type ItemDetails,
  type ItemFactsByPath,
  type ItemsById,
  type ItemSummary,
  type NameSearchResult,
  type PageGroup,
} from "@nido/core";
import { compactId } from "@nido/core/addresses";
import { acquireCatalogLock, buildSampleHome, type SampleNest } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { registerItemLookupRoutes } from "./item-lookup-routes.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { PathLog } from "./path-log.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { listenLocally, openEventStream } from "./testing/event-stream.js";

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-item-lookup-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  homePath = home.homePath;
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const byPath = (path: string, headers: Record<string, string> = {}) =>
  app.inject({
    method: "GET",
    url: `/v1/nests/${nest.id}/items/by-path?path=${encodeURIComponent(path)}`,
    headers,
  });

const identify = (payload: object, nestId = nest.id) =>
  app.inject({ method: "POST", url: `/v1/nests/${nestId}/items/identify`, payload });

const byId = (id: string) => app.inject({ method: "GET", url: `/v1/items/${id}` });

describe("GET /v1/nests/:nestId/items/by-path", () => {
  test("gives one item's summary, with or without an ID", async () => {
    const response = await byPath("areas/health");
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    const page: ItemSummary = response.json();
    expect(page).toMatchObject({ path: "areas/health", kind: "page" });
    expect(page.id).not.toBeNull();

    const file: ItemSummary = (await byPath("inbox/notes.log")).json();
    expect(file).toMatchObject({ path: "inbox/notes.log", kind: "file", id: null });
  });

  test("is 404 for a missing path, 400 for one outside the Nest or none", async () => {
    const missing = await byPath("inbox/nothing.md");
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: "not-found" } });
    const outside = await byPath("../elsewhere");
    expect(outside.statusCode).toBe(400);
    expect(outside.json()).toMatchObject({ error: { code: "outside-root" } });
    expect(outside.body).not.toContain(dir);
    const none = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items/by-path` });
    expect(none.statusCode).toBe(400);
    expect(none.json()).toMatchObject({ error: { code: "invalid-request" } });
  });
});

describe("POST /v1/nests/:nestId/items/facts", () => {
  const facts = (payload: object, nestId = nest.id) =>
    app.inject({ method: "POST", url: `/v1/nests/${nestId}/items/facts`, payload });

  test("answers many paths at once, and changes nothing", async () => {
    await moveToTrash(nest.path, "inbox/notes.log", { authority: "local-api" });
    const page = (await byPath("areas/health")).json<ItemSummary>();
    const before = await readFile(join(nest.path, "areas/health/page.md"), "utf8");
    const paths = ["areas/health", "inbox/notes.log", "inbox/nothing.md", "../elsewhere"];
    const response = await facts({ paths });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    expect(response.json<ItemFactsByPath>().items).toEqual({
      "areas/health": { summary: page },
      "inbox/notes.log": {
        missing: true,
        trash: expect.objectContaining({ path: "inbox/notes.log" }),
      },
      "inbox/nothing.md": { missing: true },
      "../elsewhere": { missing: true },
    });
    expect(await readFile(join(nest.path, "areas/health/page.md"), "utf8")).toBe(before);
  });

  test("counts a Collection's Pages by the settings for hidden files", async () => {
    await mkdir(join(nest.path, "Tasks"));
    await writeFile(
      join(nest.path, "Tasks/page.md"),
      "---\nnido:\n  schema: nido.page.v1\n  collection:\n    views: [{name: All, layout: board}]\n---\n",
    );
    for (const name of ["one.md", "two.draft.md"]) {
      await writeFile(join(nest.path, "Tasks", name), "Task\n");
    }
    const count = async () =>
      (await facts({ paths: ["Tasks"] })).json<ItemFactsByPath>().items["Tasks"];
    expect(await count()).toMatchObject({ itemCount: 2 });
    await updateSettings(homePath, { client: "web", set: { "files.hide": ["**/*.draft.md"] } });
    expect(await count()).toMatchObject({ itemCount: 1 });
  });

  test("takes 1 to 100 paths, in a Nest it knows", async () => {
    const many = (count: number) => Array.from({ length: count }, (_, at) => `gone-${at}.md`);
    expect((await facts({ paths: many(100) })).statusCode).toBe(200);
    for (const paths of [[], many(101), [""]]) {
      const refused = await facts({ paths });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({ error: { code: "invalid-request" } });
    }
    expect((await facts({ paths: ["a.md"] }, createId())).statusCode).toBe(404);
  });
});

describe("a gone item that's in the trash", () => {
  test("by path, the 404 says which entry holds it, or the trashed folder it was in", async () => {
    const entry = await moveToTrash(nest.path, "inbox/notes.log", { authority: "local-api" });
    const trashed = await byPath("inbox/notes.log");
    expect(trashed.statusCode).toBe(404);
    expect(trashed.json<unknown>()).toEqual({
      error: {
        code: "not-found",
        message: expect.any(String),
        trash: {
          entryId: entry.id,
          path: "inbox/notes.log",
          trashedAt: entry.trashedAt,
          expiresAt: null,
        },
      },
    });

    const folder = await moveToTrash(nest.path, "areas", { authority: "local-api" });
    const inside = await byPath("areas/health");
    expect(inside.json()).toMatchObject({
      error: { code: "not-found", insideTrashed: { entryId: folder.id, path: "areas" } },
    });
    expect(inside.json<{ error: object }>().error).not.toHaveProperty("trash");
  });

  test("by ID, the 404 says which entry holds it, or the trashed folder it was in", async () => {
    const { id } = (await identify({ path: "inbox/notes.log" })).json<EnsuredItemId>();
    const page = (await byPath("areas/health")).json<ItemSummary>();
    const entry = await moveToTrash(nest.path, "inbox/notes.log", { authority: "local-api" });
    const gone = await byId(id);
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toMatchObject({
      error: {
        code: "item-not-found",
        nestId: nest.id,
        trash: {
          entryId: entry.id,
          path: "inbox/notes.log",
          trashedAt: entry.trashedAt,
          expiresAt: null,
        },
      },
    });

    const folder = await moveToTrash(nest.path, "areas", { authority: "local-api" });
    const inside = await byId(page.id!);
    expect(inside.json()).toMatchObject({
      error: {
        code: "item-not-found",
        nestId: nest.id,
        insideTrashed: { entryId: folder.id, path: "areas" },
      },
    });
  });

  test("leaves both out when the trash doesn't hold it", async () => {
    const missing = await byPath("inbox/nothing.md");
    expect(missing.json<{ error: object }>().error).not.toHaveProperty("trash");
    expect(missing.json<{ error: object }>().error).not.toHaveProperty("insideTrashed");
  });
});

describe("POST /v1/nests/:nestId/items/identify", () => {
  test("keeps a Markdown file's ID in its frontmatter", async () => {
    const response = await identify({ path: "inbox/quick-note.md" });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    const ensured: EnsuredItemId = response.json();
    expect(ensured).toMatchObject({ created: true, store: "frontmatter" });
    expect(await readFile(join(nest.path, "inbox/quick-note.md"), "utf8")).toContain(ensured.id);

    // Asking again gives the same ID.
    expect((await identify({ path: "inbox/quick-note.md" })).json<unknown>()).toEqual({
      ...ensured,
      created: false,
    });
  });

  test("keeps a file's ID and a reference's in .nido/content", async () => {
    const record = async (id: string) =>
      JSON.parse(await readFile(join(nest.path, ".nido/content", `${id}.json`), "utf8"));
    const file: EnsuredItemId = (await identify({ path: "inbox/notes.log" })).json();
    expect(file).toMatchObject({ created: true, store: "records" });
    expect(await record(file.id)).toMatchObject({ kind: "file", path: "inbox/notes.log" });

    const reference: EnsuredItemId = (await identify({ path: "resources/health.nido-ref" })).json();
    expect(reference).toMatchObject({ created: true, store: "records" });
    expect(await record(reference.id)).toMatchObject({
      kind: "reference",
      path: "resources/health.nido-ref",
    });
  });

  test("refuses .nido and .git internals, paths outside the Nest, and unknown Nests", async () => {
    for (const path of [".nido/nest.json", "code/app/.git/HEAD", "."]) {
      const response = await identify({ path });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "not-identifiable" } });
    }
    const outside = await identify({ path: "../elsewhere.md" });
    expect(outside.statusCode).toBe(400);
    expect(outside.json()).toMatchObject({ error: { code: "outside-root" } });
    const missing = await identify({ path: "inbox/nothing.md" });
    expect(missing.statusCode).toBe(404);
    expect((await identify({})).json()).toMatchObject({ error: { code: "invalid-request" } });
    const unknown = await identify({ path: "inbox/notes.log" }, "no-such-nest");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: { code: "nest-not-found" } });
  });

  test("is 503 catalog-busy while the catalog lock is held", async () => {
    const release = await acquireCatalogLock(nest.path);
    try {
      // The identify waits 5s for the lock before giving up.
      const busy = await identify({ path: "inbox/notes.log" });
      expect(busy.statusCode).toBe(503);
      expect(busy.json()).toMatchObject({ error: { code: "catalog-busy" } });
      expect(busy.body).not.toContain(dir);
    } finally {
      await release();
    }
  }, 15_000);
});

describe("GET /v1/items?ids=", () => {
  const byIds = (ids: string) => app.inject({ method: "GET", url: `/v1/items?ids=${ids}` });

  test("finds several items in one request, with null for an ID nothing has", async () => {
    const { id: health } = (await byPath("areas/health")).json<ItemSummary>();
    const { id: notes } = (await identify({ path: "inbox/notes.log" })).json<EnsuredItemId>();
    const gone = createId();
    const response = await byIds([health, notes, gone, health].join(","));
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    const { items } = response.json<ItemsById>();
    expect(Object.keys(items)).toEqual([health!, notes, gone]);
    expect(items[health!]).toMatchObject({ nestId: nest.id, summary: { path: "areas/health" } });
    expect(items[notes]).toMatchObject({ nestId: nest.id, summary: { path: "inbox/notes.log" } });
    expect(items[gone]).toBeNull();
  });

  test("finds an ID in its short form or in capitals, answered under the ID as asked", async () => {
    // Nido writes IDs in lowercase; the sample's IDs are all digits, so this one has letters.
    const id = "0190abcd-ef01-7abc-8def-0123456789ab";
    await writeFile(join(nest.path, "inbox/lettered.md"), createNidoPageDocument(id, "Lettered\n"));
    // The short form is what Nido's links show, so people and agents paste it.
    const asked = [compactId(id), id.toUpperCase(), compactId(id).toUpperCase(), id];
    const { items } = (await byIds(asked.join(","))).json<ItemsById>();
    expect(Object.keys(items)).toEqual(asked);
    for (const key of asked) {
      expect(items[key]).toMatchObject({ nestId: nest.id, summary: { path: "inbox/lettered.md" } });
    }
  });

  test("takes at most 100 IDs, and only IDs", async () => {
    const ids = (count: number) => Array.from({ length: count }, () => createId()).join(",");
    const hundred = ids(100);
    const answer = await byIds(hundred);
    expect(answer.statusCode).toBe(200);
    // Each ID in the order asked, every one missing.
    expect(answer.json<ItemsById>().items).toEqual(
      Object.fromEntries(hundred.split(",").map((id) => [id, null])),
    );
    expect((await byIds(ids(101))).statusCode).toBe(400);
    expect((await byIds("areas/health")).statusCode).toBe(400);
    // Neither a UUID nor its short form.
    expect((await byIds("0190abcd-ef01-7abc-8def")).statusCode).toBe(400);
    expect((await byIds(`${compactId(createId())}0`)).statusCode).toBe(400);
    expect((await byIds(`${createId()},not-an-id`)).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/v1/items" })).statusCode).toBe(400);
  });
});

describe("GET /v1/items/:id", () => {
  test("finds an item in any Nest by its ID", async () => {
    const { id } = (await byPath("areas/health")).json<ItemSummary>();
    const response = await byId(id!);
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    const found: ItemDetails = response.json();
    expect(found).toMatchObject({
      nestId: nest.id,
      summary: { id, path: "areas/health" },
      ancestorPaths: ["areas"],
    });
  });

  test("is 404 item-not-found, with where a gone item was last seen", async () => {
    const { id } = (await identify({ path: "inbox/notes.log" })).json<EnsuredItemId>();
    await rm(join(nest.path, "inbox/notes.log"));
    const gone = await byId(id);
    expect(gone.statusCode).toBe(404);
    expect(gone.body).not.toContain(dir);
    expect(gone.json<unknown>()).toEqual({
      error: {
        code: "item-not-found",
        nestId: nest.id,
        lastKnownPath: "inbox/notes.log",
        nearestExistingParent: "inbox",
      },
    });

    const unknown = await byId("0123456789abcdef0123456789abcdef");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json<unknown>()).toEqual({ error: { code: "item-not-found" } });
  });

  test("gives requests for one missing ID at once the same 404", async () => {
    const id = createId();
    const [first, second] = await Promise.all([byId(id), byId(id)]);
    expect(first.statusCode).toBe(404);
    expect(second.statusCode).toBe(404);
    expect(second.body).toBe(first.body);
  });

  // A first catalog and a watched Nest take seconds on Windows. In hooks, they don't count toward
  // the tests' own time limit, and each hook's own limit is 15s.
  describe("after a startup refresh", () => {
    beforeEach(async () => {
      await refreshNestCatalog(nest.path, { source: "startup" });
    }, 15_000);

    describe("with the Nest's event stream open", () => {
      beforeEach(async () => {
        const url = `${await listenLocally(app)}/v1/nests/${nest.id}/events`;
        await (await openEventStream(url)).readUntil("retry:");
      }, 15_000);

      test("finds a file or folder right after it gets an ID, while the Nest is watched", async () => {
        // Keeps the Nest's ID map from before the IDs exist.
        expect((await byId(createId())).statusCode).toBe(404);

        for (const path of ["inbox/notes.log", "resources/samples"]) {
          const { id }: EnsuredItemId = (await identify({ path })).json();
          const found = await byId(id);
          expect(found.statusCode).toBe(200);
          expect(found.json<ItemDetails>()).toMatchObject({ summary: { id, path } });
        }
      });

      test("finds a Markdown file right after it gets an ID, while the Nest is watched", async () => {
        // Keeps the Nest's walk and ID map from before the ID exists.
        expect((await byPath("inbox/quick-note.md")).json<ItemSummary>().id).toBeNull();
        expect((await byId(createId())).statusCode).toBe(404);

        const { id }: EnsuredItemId = (await identify({ path: "inbox/quick-note.md" })).json();
        const found = await byId(id);
        expect(found.statusCode).toBe(200);
        expect(found.json<ItemDetails>()).toMatchObject({
          summary: { id, path: "inbox/quick-note.md" },
        });
      });

      test("finds a new page by ID as soon as the API creates it in a watched Nest", async () => {
        // Look up a missing ID to cache the file list before creating the page.
        expect((await byId(createId())).statusCode).toBe(404);

        const made = await app.inject({
          method: "POST",
          url: `/v1/nests/${nest.id}/items/create`,
          payload: { kind: "page", folder: "inbox" },
        });
        const { path } = made.json<{ path: string }>();
        const { id } = (await byPath(path)).json<ItemSummary>();
        expect(id).not.toBeNull();
        const found = await byId(id!);
        expect(found.statusCode).toBe(200);
        expect(found.json<ItemDetails>()).toMatchObject({ summary: { id, path } });
      });

      test("search and the Pages list show a new ID right away, while the Nest is watched", async () => {
        const search = async (name: string) => {
          const query = new URLSearchParams({ name });
          const response = await app.inject({
            method: "GET",
            url: `/v1/nests/${nest.id}/items/search?${query}`,
          });
          return response.json<NameSearchResult>().items;
        };
        const pages = async () =>
          (await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/pages` }))
            .json<{ groups: PageGroup[] }>()
            .groups.flatMap((group) => group.pages);

        // Keeps the Nest's walk from before the IDs exist.
        expect(await search("notes.log")).toContainEqual(
          expect.objectContaining({ path: "inbox/notes.log", id: null }),
        );
        expect(await pages()).toContainEqual(
          expect.objectContaining({ path: "inbox/quick-note.md", id: null }),
        );

        // A record under .nido isn't a file change the watcher reports.
        const file: EnsuredItemId = (await identify({ path: "inbox/notes.log" })).json();
        expect(await search("notes.log")).toContainEqual(
          expect.objectContaining({ path: "inbox/notes.log", id: file.id }),
        );
        const page: EnsuredItemId = (await identify({ path: "inbox/quick-note.md" })).json();
        expect(await pages()).toContainEqual(
          expect.objectContaining({ path: "inbox/quick-note.md", id: page.id }),
        );
      });
    });

    describe("a file in a Git repository renamed on disk, with no daemon to refresh the catalog", () => {
      // Inside a repository, an item's ID is only in Nido's records, which the catalog moves.
      const renamedOnDisk = async (from: string, to: string) => {
        const { id }: EnsuredItemId = (await identify({ path: from })).json();
        await rename(join(nest.path, from), join(nest.path, to));
        return id;
      };

      test("is found where it went", async () => {
        const id = await renamedOnDisk("code/app/README.md", "code/app/NOTES.md");
        const found = await byId(id);
        expect(found.statusCode).toBe(200);
        expect(found.json<ItemDetails>()).toMatchObject({
          summary: { id, path: "code/app/NOTES.md" },
        });
      });

      test("is found with others renamed with it, in one request", async () => {
        await writeFile(join(nest.path, "code/app/CHANGES.md"), "# Changes\n");
        await refreshNestCatalog(nest.path, { source: "daemon" });
        const readme = await renamedOnDisk("code/app/README.md", "code/app/NOTES.md");
        const changes = await renamedOnDisk("code/app/CHANGES.md", "code/app/HISTORY.md");
        const response = await app.inject({
          method: "GET",
          url: `/v1/items?ids=${readme},${changes}`,
        });
        const { items } = response.json<ItemsById>();
        expect(items[readme]).toMatchObject({ summary: { path: "code/app/NOTES.md" } });
        expect(items[changes]).toMatchObject({ summary: { path: "code/app/HISTORY.md" } });
      });

      test("is 404 where it was while the catalog stays busy", async () => {
        const id = await renamedOnDisk("code/app/README.md", "code/app/NOTES.md");
        const release = await acquireCatalogLock(nest.path);
        try {
          // The refresh waits 5s for the lock before giving up.
          const gone = await byId(id);
          expect(gone.statusCode).toBe(404);
          expect(gone.json()).toMatchObject({
            error: { code: "item-not-found", lastKnownPath: "code/app/README.md" },
          });
        } finally {
          await release();
        }
      }, 15_000);
    });

    test("finds an item the index lacks while the Nest is watched", async () => {
      const id = createId();
      await writeFile(join(nest.path, "inbox/fresh.md"), createNidoPageDocument(id, "Fresh\n"));
      const stream = await openEventStream(
        `${await listenLocally(app)}/v1/nests/${nest.id}/events`,
      );
      await stream.readUntil("retry:");
      const found = await byId(id);
      expect(found.statusCode).toBe(200);
      expect(found.json<ItemDetails>()).toMatchObject({ summary: { id, path: "inbox/fresh.md" } });
    });
  });
});

test("starts a fresh lookup for the same ID after a change", async () => {
  const file = join(nest.path, "inbox/notes.log");
  const { id }: EnsuredItemId = (await identify({ path: "inbox/notes.log" })).json();
  await rename(file, join(dir, "notes.log"));

  const hub = createNestChangeHub();
  const headCache = createPageHeadCache();
  const counts = new PathLog();
  const missed = Promise.withResolvers<void>();
  const giveUp = Promise.withResolvers<void>();
  let changes = 0;
  const own = Fastify();
  await registerItemLookupRoutes(own, {
    homePath,
    headCache,
    idMaps: createKeptIdMaps(hub, createKeptCatalogs(hub, headCache, counts), counts),
    counts,
    // Pause the first lookup after it misses the file, then simulate a busy catalog.
    refresh: async () => {
      missed.resolve();
      await giveUp.promise;
      throw new Error("busy");
    },
    position: () => changes,
  });
  try {
    const ask = () => own.inject({ method: "GET", url: `/v1/items/${id}` });
    const before = ask();
    await missed.promise;
    await rename(join(dir, "notes.log"), file);
    changes += 1;
    const after = ask();
    // Wait for an unrelated lookup to give the second request time to reach the route before the
    // first lookup finishes.
    await own.inject({ method: "GET", url: `/v1/items/${createId()}` });
    giveUp.resolve();

    expect((await before).statusCode).toBe(404);
    expect((await after).statusCode).toBe(200);
    expect((await after).json<ItemDetails>()).toMatchObject({
      summary: { id, path: "inbox/notes.log" },
    });
  } finally {
    giveUp.resolve();
    await own.close();
  }
});

test("refuses a host that isn't local", async () => {
  const response = await byPath("areas/health", { host: "evil.example" });
  expect(response.statusCode).toBe(403);
  expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
});

describe("Item lookups with old ID records in one Nest", () => {
  test("returns 409 for listings in the affected Nest and finds IDs in other Nests", async () => {
    await app.close();
    const home = await buildSampleHome(join(dir, "two-nests"), { variant: "full" });
    const [old, other] = home.nests;
    app = await createSignedInApp({ homePath: home.homePath });
    const items = join(old!.path, ".nido", "content", "items");
    await mkdir(items, { recursive: true });
    await writeFile(join(items, `${createId()}.json`), "{}");

    const listed = await app.inject({ method: "GET", url: `/v1/nests/${old!.id}/items?path=.` });
    expect(listed.statusCode).toBe(409);
    expect(listed.json()).toMatchObject({
      error: { code: "old-id-records", message: expect.stringContaining("old format") },
    });
    expect(listed.body).not.toContain(dir);

    const [one, two] = [Object.values(other!.pageIds)[0]!, createId()];
    await writeFile(join(other!.path, "two.md"), createNidoPageDocument(two, "Two\n"));
    expect((await byId(one)).json()).toMatchObject({ nestId: other!.id });
    const both = await app.inject({ method: "GET", url: `/v1/items?ids=${one},${two}` });
    expect(both.statusCode).toBe(200);
    // The Nest that needs updating may differ from the one the reader has open.
    const refused = (await byId(createId())).json<ApiErrorBody>().error;
    expect(refused.code).toBe("old-id-records");
    expect(refused.message).toContain(`“${old!.displayName}”`);
    expect(refused.message).not.toMatch(/this nest/i);

    // Return the known item and flag only the ID that might belong to the Nest with old records.
    const unknown = createId();
    const mixed = await app.inject({ method: "GET", url: `/v1/items?ids=${one},${unknown}` });
    expect(mixed.statusCode).toBe(200);
    expect(mixed.json<ItemsById>()).toEqual({
      items: { [one]: both.json<ItemsById>().items[one] ?? null, [unknown]: null },
      unreadable: [unknown],
    });
    expect(both.json()).not.toHaveProperty("unreadable");
  });
});

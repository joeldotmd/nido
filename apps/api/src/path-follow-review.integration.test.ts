import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createItem, createPageHeadCache, renamePage, updateSettings } from "@nido/core";
import type { MovePreview } from "@nido/core/move-review";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { errorReply } from "./error-reply.js";
import { registerItemLookupRoutes } from "./item-lookup-routes.js";
import { registerItemRoutes } from "./item-routes.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps, type KeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import { registerPageTitleRoutes } from "./page-title-routes.js";
import { MOVE_COUNT_HEADER, PathLog, READ_TRIES } from "./path-log.js";

/** Check that requests follow renamed items and reject old paths that now point to replacements. */

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;
let base = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-path-review-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath });
  base = `/v1/nests/${nest.id}`;
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const label = (answer: { headers: Record<string, unknown> }) =>
  String(answer.headers[MOVE_COUNT_HEADER]);
const send = (method: "GET" | "POST", url: string, payload?: object) =>
  app.inject({
    method,
    url: url.startsWith("/v1/items") ? url : `${base}${url}`,
    ...(payload && { payload }),
  });
const reading = async () => label(await send("GET", "/items?path=."));
const code = (answer: { json<T>(): T }) => answer.json<{ error: { code: string } }>().error.code;

async function make(files: Record<string, string | null>) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) await mkdir(join(nest.path, path), { recursive: true });
    else await writeFile(join(nest.path, path), text);
  }
}

async function upload(plan: object, files: Record<string, string>) {
  const form = new FormData();
  form.append("plan", JSON.stringify(plan));
  for (const [path, text] of Object.entries(files)) {
    form.append("path", path);
    form.append("file", new Blob([text]), path.split("/").at(-1)!);
  }
  const encoded = new Response(form);
  return app.inject({
    method: "POST",
    url: `${base}/uploads`,
    headers: { "content-type": encoded.headers.get("content-type")! },
    payload: Buffer.from(await encoded.arrayBuffer()),
  });
}

async function preview(payload: object): Promise<MovePreview & { id: string }> {
  const started = await send("POST", "/moves", payload);
  expect(started.statusCode).toBe(202);
  const { id } = started.json<{ id: string }>();
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const state = (await send("GET", `/moves/${id}`)).json<MovePreview>();
    if (state.state !== "planning") return { ...state, id };
    await Bun.sleep(10);
  }
  throw new Error("The preview didn't finish");
}

async function run(id: string): Promise<MovePreview> {
  expect((await send("POST", `/moves/${id}/run`, { confirmed: true })).statusCode).toBe(202);
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const state = (await send("GET", `/moves/${id}`)).json<MovePreview>();
    if (state.state !== "running") return state;
    await Bun.sleep(10);
  }
  throw new Error("The move didn't finish");
}

/**
 * An app with the list, lookup and title routes on one queue and log. `rename` stands in for
 * Core's, so a test can hold a title save; `wrap` changes the ID maps the lookups use.
 */
async function lookupApp(
  options: {
    rename?: typeof renamePage;
    wrap?: (idMaps: KeptIdMaps) => KeptIdMaps;
  } = {},
) {
  await app.close();
  const moves = new NestQueue();
  const counts = new PathLog({ queue: moves });
  const hub = createNestChangeHub();
  const headCache = createPageHeadCache();
  const catalogs = createKeptCatalogs(hub, headCache, counts);
  const kept = createKeptIdMaps(hub, catalogs, counts);
  const idMaps = options.wrap?.(kept) ?? kept;
  app = createBareRoutesApp();
  app.setErrorHandler((error, _request, reply) => {
    const { status, body } = errorReply(error);
    return reply.code(status).send(body);
  });
  app.addHook("preClose", async () => hub.close());
  await registerItemRoutes(app, { homePath, headCache, idMaps, catalogs, counts });
  await registerItemLookupRoutes(app, { homePath, headCache, idMaps, moves, counts });
  await registerPageTitleRoutes(app, {
    homePath,
    idMaps,
    moves,
    counts,
    ...(options.rename && { rename: options.rename }),
  });
  return { moves, counts };
}

describe("Identify during a page rename", () => {
  test("keeps the original page ID when Identify arrives during a title save", async () => {
    let release = () => {};
    const gate = new Promise<void>((done) => (release = done));
    let reached = () => {};
    const inRename = new Promise<void>((done) => (reached = done));
    await lookupApp({
      rename: async (...args) => {
        reached();
        await gate;
        return renamePage(...args);
      },
    });
    const trip = (await createItem(nest.path, { kind: "page", folder: ".", name: "Trip" })).path;
    const seen = await reading();
    const first = await send("POST", "/items/identify", { path: trip, seen });
    expect(first.statusCode).toBe(200);
    const { id } = first.json<{ id: string }>();

    const saving = send("POST", "/items/title", { path: trip, seen, title: "Journey" });
    await inRename;
    const again = send("POST", "/items/identify", { path: trip, seen });
    await Bun.sleep(30);
    release();
    expect((await saving).statusCode).toBe(200);
    const answer = await again;
    expect(answer.json()).toMatchObject({ id, created: false });
    expect(await readFile(join(nest.path, "journey/page.md"), "utf8")).toContain(id);
    expect((await send("GET", `/v1/items/${id}`)).statusCode).toBe(200);
  });
});

describe("Batch lookup after a path change", () => {
  test("finds the moved page at its new path and returns null for an unknown ID", async () => {
    let afterFresh: (() => Promise<void>) | null = null;
    await lookupApp({
      // A title save that ends just after the first try built its fresh map.
      wrap: (kept) => ({
        ...kept,
        async lookup(nests) {
          const lookup = await kept.lookup(nests);
          return {
            ...lookup,
            async freshIdMap(of) {
              const map = await lookup.freshIdMap(of);
              const now = afterFresh;
              afterFresh = null;
              await now?.();
              return map;
            },
          };
        },
      }),
    });
    const trip = (await createItem(nest.path, { kind: "page", folder: ".", name: "Trip" })).path;
    const seen = await reading();
    const { id } = (await send("POST", "/items/identify", { path: trip, seen })).json<{
      id: string;
    }>();
    afterFresh = async () => {
      const saved = await send("POST", "/items/title", { path: trip, seen, title: "Journey" });
      expect(saved.statusCode).toBe(200);
    };
    const unknown = "01900000-0000-7000-8000-00000000dead";
    const found = await send("GET", `/v1/items?ids=${id},${unknown}`);
    const items = found.json<{ items: Record<string, { summary: { path: string } } | null> }>()
      .items;
    expect(items[unknown]).toBeNull();
    expect(items[id]?.summary.path).toBe("journey");
  });
});

describe("Batch lookup across Nests", () => {
  test("never holds one Nest while it waits for a long move in another", async () => {
    // Look up one page from each of two Nests in the same Home.
    const full = await buildSampleHome(join(dir, "full"), { variant: "full" });
    homePath = full.homePath;
    const [first, second] = full.nests as [SampleNest, SampleNest];
    nest = first;
    base = `/v1/nests/${first.id}`;
    const quiet = { after: () => {}, changes: () => [], failed: () => [] };
    let lookups = 0;
    let longMove: Promise<unknown> = Promise.resolve();
    const long = Promise.withResolvers<void>();
    const { moves, counts } = await lookupApp({
      // Finish a short change in both Nests during each of the first three lookups. On the third,
      // start a long move in the second Nest.
      wrap: (kept) => ({
        ...kept,
        async lookup(nests) {
          lookups += 1;
          if (lookups <= READ_TRIES) {
            const small = (id: string) =>
              moves.run(id, () => counts.during(id, async () => {}, quiet));
            await Promise.all([small(first.id), small(second.id)]);
            if (lookups === READ_TRIES) {
              longMove = moves.run(second.id, () =>
                counts.during(second.id, () => long.promise, quiet),
              );
            }
          }
          return kept.lookup(nests);
        },
      }),
    });
    const ids = await Promise.all(
      [first, second].map(async (inNest) => {
        const made = await createItem(inNest.path, { kind: "page", folder: ".", name: "Trip" });
        const list = await app.inject({
          method: "GET",
          url: `/v1/nests/${inNest.id}/items?path=.`,
        });
        const seen = label(list);
        const answer = await app.inject({
          method: "POST",
          url: `/v1/nests/${inNest.id}/items/identify`,
          payload: { path: made.path, seen },
        });
        return answer.json<{ id: string }>().id;
      }),
    );
    const found = app.inject({ method: "GET", url: `/v1/items?ids=${ids.join(",")}` });
    // The first Nest must save the title before we release the move in the second Nest.
    while (lookups < READ_TRIES) await Bun.sleep(5);
    const seen = await reading();
    const saving = send("POST", "/items/title", { path: "trip", seen, title: "Journey" });
    const saved = await Promise.race([saving, Bun.sleep(2000).then(() => null)]);
    long.resolve();
    await longMove;
    expect(saved?.statusCode).toBe(200);
    const items = (await found).json<{ items: Record<string, { nestId: string } | null> }>().items;
    expect(ids.map((id) => items[id]?.nestId)).toEqual([first.id, second.id]);
  });
});

describe("Uploads to a renamed folder", () => {
  test("saves the upload under a new name when Duplicate names is set to Keep both", async () => {
    await updateSettings(homePath, { set: { "files.duplicateNames": "keep-both" } });
    await make({ shelf: null, "shelf/a.txt": "old" });
    const seen = await reading();
    const renamed = await preview({ from: "shelf", fromSeen: seen, to: "rack", toSeen: seen });
    expect((await run(renamed.id)).state).toBe("complete");
    const uploaded = await upload({ folder: "shelf", folderSeen: seen }, { "a.txt": "new" });
    expect(uploaded.statusCode).toBe(200);
    expect(await readFile(join(nest.path, "rack/a (2).txt"), "utf8")).toBe("new");
    expect(await readFile(join(nest.path, "rack/a.txt"), "utf8")).toBe("old");
  });
});

/** Whether this disk opens a file by a name in another letter case, as on a Mac or Windows. */
function ignoresCase(): boolean {
  const probe = mkdtempSync(join(tmpdir(), "nido-case-"));
  try {
    writeFileSync(join(probe, "Probe"), "");
    return existsSync(join(probe, "PROBE"));
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
}

describe("Replacements on case-insensitive disks", () => {
  // Run only on case-insensitive disks. A case-sensitive disk can store both names as separate
  // files.
  test.skipIf(!ignoresCase())(
    "rejects an old row after an upload, merge, move, or restore replaces an item with a name that differs only in case",
    async () => {
      await updateSettings(homePath, { set: { "files.duplicateNames": "ask" } });
      const replacedBy = async (doIt: (seen: string) => Promise<void>, old: string) => {
        const seen = await reading();
        await doIt(seen);
        const row = await send("POST", "/trash", { path: old, seen });
        expect([old, row.statusCode, code(row)]).toEqual([old, 409, "item-gone"]);
      };

      await make({ photos: null, "photos/IMG_1.JPG": "old" });
      await replacedBy(async (seen) => {
        const sent = await upload(
          { folder: "photos", folderSeen: seen, choices: { "img_1.jpg": "replace" } },
          { "img_1.jpg": "new" },
        );
        expect(sent.statusCode).toBe(200);
      }, "photos/IMG_1.JPG");

      await make({ Albums: null, "Albums/b.png": "old" });
      await replacedBy(async (seen) => {
        const sent = await upload(
          { folder: ".", folderSeen: seen, choices: { albums: "merge" } },
          { "albums/B.PNG": "new" },
        );
        expect(sent.statusCode).toBe(200);
      }, "Albums/b.png");

      await make({ shelf: null, "shelf/Note.txt": "old", "note.txt": "new" });
      await replacedBy(async (seen) => {
        const move = await preview({
          from: "note.txt",
          fromSeen: seen,
          to: "shelf/note.txt",
          toSeen: seen,
          ifTaken: "replace",
        });
        expect((await run(move.id)).state).toBe("complete");
      }, "shelf/Note.txt");

      await make({ "Old.txt": "trashed" });
      const trashed = await send("POST", "/trash", { path: "Old.txt" });
      const { entry } = trashed.json<{ entry: { id: string } }>();
      await make({ "OLD.TXT": "here" });
      await replacedBy(async () => {
        const back = await send("POST", `/trash/${entry.id}/restore`, { ifTaken: "replace" });
        expect(back.statusCode).toBe(200);
      }, "OLD.TXT");

      // Restore `Photos/a.txt` over a new file after renaming the folder to `photos`. A row read
      // just before the restore must not reach the restored file.
      await make({ Photos: null, "Photos/a.txt": "trashed" });
      const inPhotos = await send("POST", "/trash", { path: "Photos/a.txt" });
      const photo = inPhotos.json<{ entry: { id: string } }>().entry;
      await rename(join(nest.path, "Photos"), join(nest.path, "photos"));
      await make({ "photos/a.txt": "here" });
      await replacedBy(async () => {
        const back = await send("POST", `/trash/${photo.id}/restore`, { ifTaken: "replace" });
        expect(back.statusCode).toBe(200);
      }, "photos/a.txt");
    },
  );
});

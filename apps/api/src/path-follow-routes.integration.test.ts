import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance, InjectOptions } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { MOVE_COUNT_HEADER } from "./path-log.js";

/**
 * Send each route a path from before a title save renamed its folder. Check that reads and writes
 * reach the new location and that the API rejects readings it can’t use.
 */

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;
let base = "";
/** The original folder path and the reading from before the title save. */
let folder = "";
let before = "";
/** The folder path and reading returned by the title save. */
let moved = "";
let after = "";

const label = (answer: { headers: Record<string, unknown> }) =>
  String(answer.headers[MOVE_COUNT_HEADER]);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-path-follow-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath });
  base = `/v1/nests/${nest.id}`;
  const made = await app.inject({
    method: "POST",
    url: `${base}/items/create`,
    payload: { kind: "page", folder: ".", name: "Plans" },
  });
  folder = made.json<{ path: string }>().path;
  // A page inside makes the folder a Collection; the files are for the file routes.
  await app.inject({
    method: "POST",
    url: `${base}/items/create`,
    payload: { kind: "page", folder },
  });
  for (const name of ["note.txt", "page.html", "clip.mp4", "song.mp3"]) {
    await writeFile(join(nest.path, folder, name), name === "page.html" ? "<p>hi</p>" : "hi");
  }
  before = label(await app.inject({ method: "GET", url: `${base}/items?path=.` }));
  const titled = await app.inject({
    method: "POST",
    url: `${base}/items/title`,
    payload: { path: folder, title: "Keep me" },
  });
  moved = titled.json<{ path: string }>().path;
  after = label(titled);
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

type Row = {
  name: string;
  /** Build a request for the folder or one of its items using the supplied reading. */
  request: (path: (inside?: string) => string, seen: string | undefined) => InjectOptions;
};

const query = (path: string, seen: string | undefined, extra: Record<string, string> = {}) => ({
  path,
  ...(seen === undefined ? {} : { seen }),
  ...extra,
});

/**
 * For each read, check the response for evidence that it reached the renamed folder or the intended
 * file inside it.
 */
const READS: (Row & { shows: (answer: { body: string }) => unknown })[] = [
  {
    name: "by-path",
    request: (at, seen) => get("/items/by-path", query(at(), seen)),
    shows: (answer) => (JSON.parse(answer.body) as { path: string }).path,
  },
  {
    name: "raw",
    request: (at, seen) => get("/raw", query(at("note.txt"), seen)),
    shows: (answer) => answer.body,
  },
  {
    name: "archive",
    request: (at, seen) => get("/archive", query(at(), seen)),
    shows: (answer) => answer.body.length > 0,
  },
  {
    name: "html preview",
    request: (at, seen) => get("/html-preview", query(at("page.html"), seen)),
    shows: (answer) => answer.body,
  },
  {
    name: "delete preview",
    request: (at, seen) => get("/items/delete-preview", query(at(), seen)),
    shows: (answer) => (JSON.parse(answer.body) as { kind: string }).kind,
  },
  {
    name: "fields",
    request: (at, seen) => get("/items/fields", query(at(), seen)),
    shows: (answer) => (JSON.parse(answer.body) as { revision: string }).revision,
  },
  {
    name: "upload clashes",
    request: (at, seen) =>
      post("/uploads/clashes", {
        folder: at(),
        folderSeen: seen,
        items: [{ name: "note.txt", kind: "file" }],
      }),
    shows: (answer) => (JSON.parse(answer.body) as { clashes: unknown[] }).clashes.length,
  },
];

/**
 * The sample audio file has no usable cover, so check only that the API rejects invalid or outdated
 * paths.
 */
const CONTENT_READS: Row[] = [
  {
    name: "audio cover",
    request: (at, seen) => get("/items/audio-cover", query(at("song.mp3"), seen)),
  },
];

/** Queued writes that accept a path and its reading. */
const WRITES: Row[] = [
  {
    name: "create",
    request: (at, seen) =>
      post("/items/create", { kind: "file", folder: at(), name: "new.txt", folderSeen: seen }),
  },
  {
    name: "identify",
    request: (at, seen) => post("/items/identify", { path: at("note.txt"), seen }),
  },
  {
    name: "title",
    request: (at, seen) => post("/items/title", { path: at(), seen, title: "Trip" }),
  },
  { name: "trash", request: (at, seen) => post("/trash", { path: at("note.txt"), seen }) },
  {
    name: "delete",
    request: (at, seen) => post("/items/delete", { path: at("note.txt"), seen, confirmed: true }),
  },
  {
    name: "field value",
    request: (at, seen) =>
      post("/items/fields/value", { path: at(), seen, revision: "r", name: "due", value: null }),
  },
  {
    name: "field change",
    request: (at, seen) =>
      post("/items/fields/change", {
        path: at(),
        seen,
        revision: "r",
        change: { kind: "add", name: "due", type: "date" },
      }),
  },
  {
    name: "Collection change",
    request: (at, seen) =>
      post("/items/collection/change", {
        path: at(),
        seen,
        revision: "r",
        change: { kind: "add-view", view: { name: "Table", layout: "table" } },
      }),
  },
];

function get(route: string, values: Record<string, string>): InjectOptions {
  return { method: "GET", url: `${base}${route}`, query: values };
}

function post(route: string, payload: Record<string, unknown>): InjectOptions {
  return { method: "POST", url: `${base}${route}`, payload };
}

/** Build a path inside the folder at `top`. */
const within =
  (top: string) =>
  (inside?: string): string =>
    inside === undefined ? top : `${top}/${inside}`;

describe("Routes that take a path", () => {
  test("a read by an old path and its reading answers from where the item is now", async () => {
    for (const row of READS) {
      const old = await app.inject(row.request(within(folder), before));
      const now = await app.inject(row.request(within(moved), undefined));
      expect([row.name, old.statusCode, label(old), row.shows(old)]).toEqual([
        row.name,
        200,
        after,
        row.shows(now),
      ]);
    }
  });

  test("a reading from another start is refused, and nothing changes", async () => {
    const other = "0198c5a8-0000-7000-8000-000000000000.0";
    for (const row of [...READS, ...CONTENT_READS, ...WRITES]) {
      const answer = await app.inject(row.request(within(folder), other));
      expect([
        row.name,
        answer.statusCode,
        answer.json<{ error: { code: string } }>().error.code,
      ]).toEqual([row.name, 409, "reading-stale"]);
    }
    const list = await app.inject({ method: "GET", url: `${base}/items?path=${moved}` });
    const names = list.json<{ items: { name: string }[] }>().items.map((item) => item.name);
    expect(names).toContain("note.txt");
    expect(names).not.toContain("new.txt");
  });

  test("an item that went to the trash is refused, even with a new item at its path", async () => {
    await app.inject(post("/trash", { path: moved, seen: after }));
    const made = await app.inject({
      method: "POST",
      url: `${base}/items/create`,
      payload: { kind: "page", folder: ".", name: "Keep me" },
    });
    expect(made.json<{ path: string }>().path).toBe(moved);
    for (const row of [...READS, ...CONTENT_READS, ...WRITES]) {
      const answer = await app.inject(row.request(within(folder), before));
      expect([
        row.name,
        answer.statusCode,
        answer.json<{ error: { code: string } }>().error.code,
      ]).toEqual([row.name, 409, "item-gone"]);
    }
  });

  test("each write by an old path and its reading acts where the item is now", async () => {
    const at = within(folder);
    const status = async (path: string) =>
      (await app.inject(get("/items/by-path", { path }))).statusCode;
    const [create, identify, title, trash, remove] = WRITES;

    expect((await app.inject(create!.request(at, before))).statusCode).toBe(201);
    expect(await status(`${moved}/new.txt`)).toBe(200);

    const identified = await app.inject(identify!.request(at, before));
    const byPath = await app.inject(get("/items/by-path", { path: `${moved}/note.txt` }));
    expect(identified.json<{ id: string }>().id).toBe(byPath.json<{ id: string }>().id);

    expect((await app.inject(trash!.request(at, before))).statusCode).toBe(200);
    expect(await status(`${moved}/note.txt`)).toBe(404);

    await writeFile(join(nest.path, moved, "note.txt"), "again");
    const fresh = label(await app.inject(get("/items", { path: moved })));
    expect((await app.inject(remove!.request(within(moved), fresh))).statusCode).toBe(200);
    expect(await status(`${moved}/note.txt`)).toBe(404);

    const renamed = await app.inject(title!.request(at, before));
    const { path } = renamed.json<{ path: string }>();
    expect([renamed.statusCode, await status(path), await status(moved)]).toEqual([200, 200, 404]);
  });

  test("each item found by ID carries its own Nest's reading", async () => {
    const found = await app.inject(get("/items/by-path", { path: moved }));
    const { id } = found.json<{ id: string }>();
    const answer = await app.inject({ method: "GET", url: `/v1/items?ids=${id}` });
    const item = answer.json<{ items: Record<string, { seen: string }> }>().items[id]!;
    expect(item.seen).toBe(after);
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPageHeadCache, renamePage } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { createBareRoutesApp } from "./testing/bare-routes-app.js";
import { errorReply } from "./error-reply.js";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps } from "./kept-id-maps.js";
import { registerItemRoutes } from "./item-routes.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";
import { createNestChangeHub } from "./nest-change-hub.js";
import { NestQueue } from "./nest-queue.js";
import { registerPageTitleRoutes } from "./page-title-routes.js";

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-move-counts-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const label = (answer: { headers: Record<string, unknown> }) => answer.headers[MOVE_COUNT_HEADER];

describe("Move counts on API responses", () => {
  test("includes the move count when reading items or Collections, creating an item, or saving a title", async () => {
    app = await createSignedInApp({ homePath });
    const base = `/v1/nests/${nest.id}`;
    const made = await app.inject({
      method: "POST",
      url: `${base}/items/create`,
      payload: { kind: "page", folder: "." },
    });
    const start = String(label(made)).split(".")[0];
    expect(label(made)).toBe(`${start}.0`);
    const { path } = made.json<{ path: string }>();
    const found = await app.inject({
      method: "GET",
      url: `${base}/items/by-path`,
      query: { path },
    });
    const id = found.json<{ id: string }>().id;
    // Add a child page so the API can read the parent as a Collection.
    await app.inject({
      method: "POST",
      url: `${base}/items/create`,
      payload: { kind: "page", folder: path },
    });
    const reads = [
      `${base}/items?path=.`,
      `${base}/items?path=.&pagesOnly=true`,
      `${base}/pages`,
      `${base}/projects`,
      `${base}/items/search?name=untitled`,
      `${base}/items/by-path?path=${path}`,
      `/v1/items/${id}`,
      `${base}/items/collection?path=${path}&today=2027-01-14`,
      `${base}/items/fields?path=${path}`,
    ];
    for (const url of reads) {
      const answer = await app.inject({ method: "GET", url });
      expect([url, answer.statusCode, label(answer)]).toEqual([url, 200, `${start}.0`]);
    }
    // A batch can span Nests, so each item carries its own reading instead of sharing a response
    // header.
    expect(label(await app.inject({ method: "GET", url: `/v1/items?ids=${id}` }))).toBeUndefined();
    const titled = await app.inject({
      method: "POST",
      url: `${base}/items/title`,
      payload: { path, title: "Keep me" },
    });
    expect(label(titled)).toBe(`${start}.1`);
    for (const url of [`${base}/items?path=.`, `/v1/items/${id}`]) {
      expect(label(await app.inject({ method: "GET", url }))).toBe(`${start}.1`);
    }
    // A rejected title leaves the count unchanged because the folder stayed in place.
    const other = await app.inject({
      method: "POST",
      url: `${base}/items/create`,
      payload: { kind: "page", folder: "." },
    });
    const refused = await app.inject({
      method: "POST",
      url: `${base}/items/title`,
      payload: { path: other.json<{ path: string }>().path, title: "CON" },
    });
    expect(refused.statusCode).toBe(400);
    expect(label(await app.inject({ method: "GET", url: `${base}/items` }))).toBe(`${start}.1`);
  });

  test("uses a different ID each time the API starts", async () => {
    app = await createSignedInApp({ homePath });
    const first = label(await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items` }));
    await app.close();
    app = await createSignedInApp({ homePath });
    const second = label(await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items` }));
    expect(String(second).split(".")[0]).not.toBe(String(first).split(".")[0]);
  });

  test("answers during a title save with the folder as it was, and the count from before", async () => {
    const counts = new PathLog();
    const hub = createNestChangeHub();
    const headCache = createPageHeadCache();
    const catalogs = createKeptCatalogs(hub, headCache, counts);
    const idMaps = createKeptIdMaps(hub, catalogs, counts);
    let reached: () => void = () => {};
    const inside = new Promise<void>((done) => (reached = done));
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => (release = done));
    app = createBareRoutesApp();
    app.setErrorHandler((error, _request, reply) => {
      const { status, body } = errorReply(error);
      return reply.code(status).send(body);
    });
    app.addHook("preClose", async () => hub.close());
    await registerItemRoutes(app, { homePath, headCache, idMaps, catalogs, counts });
    await registerPageTitleRoutes(app, {
      homePath,
      idMaps,
      moves: new NestQueue(),
      counts,
      rename: async (...args) => {
        reached();
        await gate;
        return renamePage(...args);
      },
    });
    const base = `/v1/nests/${nest.id}`;
    const before = await app.inject({ method: "GET", url: `${base}/items?path=resources` });
    const names = (answer: { json<T>(): T }) =>
      answer.json<{ items: { name: string }[] }>().items.map((item) => item.name);
    expect(names(before)).toContain("syntax-tour");

    const titled = app.inject({
      method: "POST",
      url: `${base}/items/title`,
      payload: { path: "resources/syntax-tour", title: "Tour" },
    });
    await inside;
    const list = await app.inject({ method: "GET", url: `${base}/items?path=resources` });
    expect(label(list)).toBe(`${counts.start}.0`);
    expect(names(list)).toContain("syntax-tour");
    release();
    const title = await titled;
    expect(label(title)).toBe(`${counts.start}.1`);
    // The row read during the save should now lead to the renamed folder.
    expect(counts.follow(nest.id, "resources/syntax-tour", String(label(list)))).toBe(
      "resources/tour",
    );
  });
});

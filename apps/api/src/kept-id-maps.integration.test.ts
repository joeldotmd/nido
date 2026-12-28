import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPageHeadCache,
  ensureItemId,
  loadRegisteredNests,
  type RegisteredNest,
} from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { createKeptCatalogs } from "./kept-catalogs.js";
import { createKeptIdMaps, type KeptIdMaps } from "./kept-id-maps.js";
import { createNestChangeHub, type NestChangeHub } from "./nest-change-hub.js";
import { listenLocally, openEventStream, type EventStream } from "./testing/event-stream.js";
import { PathLog } from "./path-log.js";

const counts = new PathLog();

/** What writing a file in `inbox` sends. */
const INBOX_CHANGED = '{"type":"folder-changed","path":"inbox"}';

let dir = "";
let nest: RegisteredNest;
let hub: NestChangeHub;
let maps: KeptIdMaps;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-kept-id-maps-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = (await loadRegisteredNests(home.homePath))[0]!;
  hub = createNestChangeHub({ watch: { debounceMs: 20, maxWaitMs: 100, pollMs: 50 } });
  maps = createKeptIdMaps(hub, createKeptCatalogs(hub, createPageHeadCache(), counts), counts);
  app = Fastify();
  app.addHook("preClose", async () => hub.close());
  app.get("/events", (_request, reply) => hub.subscribe(nest, reply));
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function watch(): Promise<EventStream> {
  const stream = await openEventStream(`${await listenLocally(app)}/events`);
  await stream.readUntil("retry:");
  return stream;
}

describe("createKeptIdMaps", () => {
  test("builds a new map for every request while the Nest isn't watched", async () => {
    expect(await maps.get(nest)).not.toBe(await maps.get(nest));
    const lookup = await maps.lookup([nest]);
    lookup.idMaps.set(nest.id, await maps.get(nest));
    lookup.keep();
    expect((await maps.lookup([nest])).idMaps.size).toBe(0);
  });

  test("keeps a watched Nest's map until a change or a forget", async () => {
    const stream = await watch();
    const kept = await maps.get(nest);
    expect(await maps.get(nest)).toBe(kept);
    expect((await maps.lookup([nest])).idMaps.get(nest.id)).toBe(kept);

    await writeFile(join(nest.rootPath, "inbox/new-note.md"), "# New\n");
    await stream.readUntil(INBOX_CHANGED);
    const rebuilt = await maps.get(nest);
    expect(rebuilt).not.toBe(kept);

    maps.forget(nest.id);
    expect(await maps.get(nest)).not.toBe(rebuilt);
  });

  test("doesn't keep a map that was being built when the Nest was forgotten", async () => {
    await watch();
    const building = maps.get(nest);
    maps.forget(nest.id);
    const built = await building;
    expect(await maps.get(nest)).not.toBe(built);
  });

  test("keeps the maps a lookup built while nothing changed", async () => {
    await watch();
    const lookup = await maps.lookup([nest]);
    const built = await maps.get(nest);
    maps.forget(nest.id);
    lookup.idMaps.set(nest.id, built);
    lookup.keep();
    // The forget came after the lookup started, so its map isn't kept.
    expect((await maps.lookup([nest])).idMaps.size).toBe(0);

    const next = await maps.lookup([nest]);
    next.idMaps.set(nest.id, built);
    next.keep();
    expect((await maps.lookup([nest])).idMaps.get(nest.id)).toBe(built);
  });

  test("keeps a watched Nest's map built from its files, and offers it as the fresh map", async () => {
    const stream = await watch();
    const first = await maps.lookup([nest]);
    const fresh = await first.freshIdMap(nest);
    first.idMaps.set(nest.id, fresh);
    first.keep();
    const second = await maps.lookup([nest]);
    expect(second.idMaps.get(nest.id)).toBe(fresh);
    expect(await second.freshIdMap(nest)).toBe(fresh);

    await writeFile(join(nest.rootPath, "inbox/new-note.md"), "# New\n");
    await stream.readUntil(INBOX_CHANGED);
    const changed = await maps.lookup([nest]);
    expect(changed.idMaps.size).toBe(0);
    const rebuilt = await changed.freshIdMap(nest);
    expect(rebuilt).not.toBe(fresh);
    changed.idMaps.set(nest.id, rebuilt);
    changed.keep();

    maps.forget(nest.id);
    const forgotten = await maps.lookup([nest]);
    expect(forgotten.idMaps.size).toBe(0);
    expect(await forgotten.freshIdMap(nest)).not.toBe(rebuilt);
  });

  test("discards an ID map if the lookup started before the watcher was ready", async () => {
    const { subscribe } = hub;
    let starting: ReturnType<KeptIdMaps["lookup"]> | undefined;
    hub.subscribe = (...args) => {
      const subscribed = subscribe(...args);
      starting = maps.lookup([nest]);
      return subscribed;
    };
    const built = await maps.get(nest);
    await watch();
    // Wait until the watcher is ready before trying to cache the earlier lookup's map.
    const lookup = await starting!;
    lookup.idMaps.set(nest.id, built);
    lookup.keep();
    expect((await maps.lookup([nest])).idMaps.size).toBe(0);
  });

  test("never keeps an unwatched Nest's map built from its files", async () => {
    const lookup = await maps.lookup([nest]);
    const fresh = await lookup.freshIdMap(nest);
    lookup.idMaps.set(nest.id, fresh);
    lookup.keep();
    const next = await maps.lookup([nest]);
    expect(next.idMaps.size).toBe(0);
    expect(await next.freshIdMap(nest)).not.toBe(fresh);
  });

  test("replaces a kept map when another process writes a record", async () => {
    await watch();
    const kept = await maps.get(nest);
    // As the CLI would, with no event for the watcher to see.
    const { id } = await ensureItemId(nest.rootPath, "inbox/notes.log", { idMap: kept });
    const rebuilt = await maps.get(nest);
    expect(rebuilt).not.toBe(kept);
    expect(rebuilt.get(id)).toBe("inbox/notes.log");
  });
});

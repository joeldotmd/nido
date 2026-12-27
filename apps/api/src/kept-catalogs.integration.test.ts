import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPageHeadCache,
  loadRegisteredNests,
  refreshNestCatalog,
  type RegisteredNest,
} from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { createKeptCatalogs, type KeptCatalogs } from "./kept-catalogs.js";
import { createNestChangeHub, type NestChangeHub } from "./nest-change-hub.js";
import { listenLocally, openEventStream, type EventStream } from "./testing/event-stream.js";
import { PathLog } from "./path-log.js";

const counts = new PathLog();

/** What writing a file in `inbox` sends. */
const INBOX_CHANGED = '{"type":"folder-changed","path":"inbox"}';

let dir = "";
let nest: RegisteredNest;
let hub: NestChangeHub;
let catalogs: KeptCatalogs;
let app: FastifyInstance;
let base = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-kept-catalogs-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = (await loadRegisteredNests(home.homePath))[0]!;
  hub = createNestChangeHub({ watch: { debounceMs: 20, maxWaitMs: 100, pollMs: 50 } });
  catalogs = createKeptCatalogs(hub, createPageHeadCache(), counts);
  app = Fastify();
  app.addHook("preClose", async () => hub.close());
  app.get("/events", (_request, reply) => hub.subscribe(nest, reply));
  base = await listenLocally(app);
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function watch(): Promise<EventStream> {
  const stream = await openEventStream(`${base}/events`);
  await stream.readUntil("retry:");
  return stream;
}

const paths = (catalog: { entries: Array<{ path: string }> }) =>
  catalog.entries.map((entry) => entry.path);

/** Waits until the hub no longer watches the Nest. */
async function unwatched(): Promise<void> {
  for (let tries = 0; hub.state(nest.id) !== null; tries += 1) {
    if (tries > 100) throw new Error("still watched");
    await Bun.sleep(20);
  }
}

describe("createKeptCatalogs", () => {
  test("walks for every request while the Nest isn't watched, past the index", async () => {
    await refreshNestCatalog(nest.rootPath, { source: "startup" });
    await writeFile(join(nest.rootPath, "inbox/new-note.md"), "# New\n");
    const first = await catalogs.get(nest);
    const second = await catalogs.get(nest);
    expect(second).not.toBe(first);
    expect(paths(first)).toContain("inbox/new-note.md");
    expect(paths(second)).toContain("inbox/new-note.md");
  });

  test("shares a watched Nest's walk until its files change", async () => {
    const stream = await watch();
    const kept = await catalogs.get(nest);
    expect(await catalogs.get(nest)).toBe(kept);

    await writeFile(join(nest.rootPath, "inbox/new-note.md"), "# New\n");
    await stream.readUntil(INBOX_CHANGED);
    // Windows can report one write as several changes; let the last of them arrive.
    await Bun.sleep(300);
    const walked = await catalogs.get(nest);
    expect(walked).not.toBe(kept);
    expect(paths(walked)).toContain("inbox/new-note.md");

    // A catalog write says nothing new about the files.
    await refreshNestCatalog(nest.rootPath, { source: "startup" });
    await stream.readUntil('"type":"catalog-changed"');
    expect(await catalogs.get(nest)).toBe(walked);
  });

  test("discards catalogs built before or during a title save once the save finishes", async () => {
    const stream = await watch();
    const before = await catalogs.get(nest);
    let during: unknown;
    await counts.during(
      nest.id,
      async () => {
        during = catalogs.get(nest);
        await during;
      },
      { after: () => {}, changes: () => [], failed: () => [] },
    );
    const after = await catalogs.get(nest);
    expect(after).not.toBe(before);
    expect(after).not.toBe(await during);
    expect(await catalogs.get(nest)).toBe(after);
    await stream.cancel();
  });

  test("keeps one Pages-only set per catalog, and a new catalog gets a new one", async () => {
    // Unwatched: each request reads the Nest, and its set comes from that read.
    const first = await catalogs.pageFolders(nest, await catalogs.get(nest));
    expect(first.has("areas/health")).toBe(true);
    expect(first.has("inbox")).toBe(false);
    expect(await catalogs.pageFolders(nest, await catalogs.get(nest))).not.toBe(first);

    const stream = await watch();
    const kept = await catalogs.get(nest);
    const set = await catalogs.pageFolders(nest, kept);
    expect(await catalogs.pageFolders(nest, await catalogs.get(nest))).toBe(set);

    await mkdir(join(nest.rootPath, "inbox/plan"));
    await writeFile(join(nest.rootPath, "inbox/plan/page.md"), "# Plan\n");
    await stream.readUntil('"type":"folder-changed"');
    // Windows can report one write as several changes; let the last of them arrive.
    await Bun.sleep(300);
    const walked = await catalogs.get(nest);
    expect(walked).not.toBe(kept);
    const next = await catalogs.pageFolders(nest, walked);
    expect(next).not.toBe(set);
    expect([...next].filter((path) => path.startsWith("inbox"))).toEqual(["inbox", "inbox/plan"]);
    expect(set.has("inbox")).toBe(false);
  });

  test("walks again when the watch stops and starts", async () => {
    const stream = await watch();
    const kept = await catalogs.get(nest);
    await stream.cancel();
    await unwatched();
    await writeFile(join(nest.rootPath, "inbox/new-note.md"), "# New\n");
    await watch();
    const walked = await catalogs.get(nest);
    expect(walked).not.toBe(kept);
    expect(paths(walked)).toContain("inbox/new-note.md");
  });
});

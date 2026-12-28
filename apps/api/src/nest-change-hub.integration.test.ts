import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRegisteredNests, refreshNestCatalog, type RegisteredNest } from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { createNestChangeHub, type NestChangeHub } from "./nest-change-hub.js";
import { listenLocally, openEventStream, type EventStream } from "./testing/event-stream.js";

const WATCH = { debounceMs: 20, maxWaitMs: 100, pollMs: 50 };

/** What writing a file in `inbox` sends. */
const INBOX_CHANGED = '{"type":"folder-changed","path":"inbox"}';

let dir = "";
let nest: RegisteredNest;
let hub: NestChangeHub;
let app: FastifyInstance;
let base = "";

/** Serves the hub's stream for the sample Nest at `/events`. */
async function serve(bufferSize?: number): Promise<void> {
  hub = createNestChangeHub({ bufferSize, watch: WATCH });
  app = Fastify();
  app.addHook("preClose", async () => hub.close());
  app.get("/events", (request, reply) => {
    const lastEventId = request.headers["last-event-id"];
    return hub.subscribe(nest, reply, typeof lastEventId === "string" ? lastEventId : undefined);
  });
  base = await listenLocally(app);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-change-hub-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = (await loadRegisteredNests(home.homePath))[0]!;
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const open = (lastEventId?: string) =>
  openEventStream(`${base}/events`, lastEventId ? { "last-event-id": lastEventId } : {});

/** The `id:` of the first block in `text`. */
const firstId = (text: string) => /^id: (.+)$/m.exec(text)?.[1] ?? "";

/**
 * Writes `text` to `path` in the Nest, and again each second until `stream` tells of the change
 * in `inbox`. On macOS, FSEvents can miss a write made just after the watch starts.
 */
async function writeUntilSeen(stream: EventStream, path: string, text: string): Promise<string> {
  const seen = stream.readUntil(INBOX_CHANGED);
  const file = join(nest.rootPath, path);
  await writeFile(file, text);
  const again = setInterval(() => void writeFile(file, text).catch(() => undefined), 1000);
  try {
    return await seen;
  } finally {
    clearInterval(again);
  }
}

async function until(check: () => boolean): Promise<void> {
  for (let tries = 0; !check(); tries += 1) {
    if (tries > 100) throw new Error("timed out");
    await Bun.sleep(20);
  }
}

describe("createNestChangeHub", () => {
  test("streams changes on disk, starting with the stream's position", async () => {
    await serve();
    const stream = await open();
    const opened = await stream.readUntil("event: start");
    expect(firstId(opened)).toMatch(/^[0-9a-f-]{36}:\d+$/);

    const changed = await writeUntilSeen(stream, "inbox/new-note.md", "# New\n");
    expect(changed).toMatch(
      /id: [0-9a-f-]{36}:\d+\nevent: change\ndata: \{"type":"folder-changed"/,
    );
    expect(changed).not.toContain(dir);
    const state = hub.state(nest.id);
    expect(state?.filesGeneration).toBe(state!.generation);
  });

  test("moves the files generation for a folder change, not for a catalog write", async () => {
    await serve();
    const stream = await open();
    await stream.readUntil("retry:");
    await writeUntilSeen(stream, "inbox/new-note.md", "# New\n");
    // Windows can report one write as several changes, and a late one comes as a second
    // "folder-changed". Wait for a quiet spell so the generation below is the last of them.
    await Bun.sleep(300);
    const filesGeneration = hub.state(nest.id)?.filesGeneration;
    expect(filesGeneration).toBeNumber();

    await refreshNestCatalog(nest.rootPath, { source: "startup" });
    await stream.readUntil('"type":"catalog-changed"');
    const state = hub.state(nest.id);
    expect(state?.filesGeneration).toBe(filesGeneration!);
    expect(state!.generation).toBeGreaterThan(filesGeneration!);
  });

  test("advances the change counter when the watcher is ready", async () => {
    await serve();
    const { subscribe } = hub;
    let starting = Number.POSITIVE_INFINITY;
    hub.subscribe = (...args) => {
      const subscribed = subscribe(...args);
      starting = hub.position();
      return subscribed;
    };
    await (await open()).readUntil("retry:");
    expect(hub.position()).toBeGreaterThan(starting);
  });

  test("shares one watcher per Nest and closes it with the last stream", async () => {
    await serve();
    expect(hub.state(nest.id)).toBeNull();
    const first = await open();
    const second = await open();
    await first.readUntil("retry:");
    await second.readUntil("retry:");
    const generation = hub.state(nest.id)?.generation;
    expect(generation).toBeNumber();

    await first.cancel();
    await Bun.sleep(50);
    expect(hub.state(nest.id)?.generation).toBe(generation!);
    await second.cancel();
    await until(() => hub.state(nest.id) === null);
  });

  test("replays what a reconnecting stream missed after its Last-Event-ID", async () => {
    await serve();
    const first = await open();
    const position = firstId(await first.readUntil("event: start"));
    await writeUntilSeen(first, "inbox/missed.md", "# Missed\n");

    const again = await open(position);
    const replayed = await again.readUntil(INBOX_CHANGED);
    expect(replayed).not.toContain('"type":"reset"');
    expect(replayed).not.toContain("event: start");
  });

  test("sends reset for an ID from another process or older than the buffer", async () => {
    await serve(1);
    const first = await open();
    const position = firstId(await first.readUntil("event: start"));
    for (const name of ["one", "two"]) {
      await writeUntilSeen(first, `inbox/${name}.md`, `# ${name}\n`);
    }

    const stale = await open(position);
    await stale.readUntil("retry:");
    expect(await stale.readUntil('"type":"reset"')).toContain("event: change\n");
    const foreign = await open("another-process:1");
    await foreign.readUntil("retry:");
    await foreign.readUntil('"type":"reset"');
  });

  test("closing the hub ends open streams and refuses new ones", async () => {
    await serve();
    const stream = await open();
    await stream.readUntil("retry:");
    hub.close();
    await stream.readToEnd();
    expect(hub.state(nest.id)).toBeNull();

    const late = await open();
    await late.readToEnd();
  });
});

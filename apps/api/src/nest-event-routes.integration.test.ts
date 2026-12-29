import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createProject,
  refreshNestCatalog,
  type EnsuredItemId,
  type ItemSummary,
  type ProjectList,
} from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { listenLocally, openEventStream, type EventStream } from "./testing/event-stream.js";

let dir = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-nest-events-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath: home.homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function watch(): Promise<{ base: string; stream: EventStream }> {
  const base = await listenLocally(app);
  const stream = await openEventStream(`${base}/v1/nests/${nest.id}/events`);
  await stream.readUntil("retry:");
  return { base, stream };
}

describe("GET /v1/nests/:nestId/events", () => {
  test("streams the Nest's changes until the app closes", async () => {
    const { base, stream } = await watch();
    expect(stream.response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    const created = await fetch(`${base}/v1/nests/${nest.id}/items/identify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "inbox/quick-note.md" }),
    });
    expect(created.status).toBe(200);
    const changed = await stream.readUntil('"path":"inbox"');
    expect(changed).toContain("event: change\n");
    expect(changed).not.toContain(dir);

    await app.close();
    await stream.readToEnd();
  });

  test("advances the position when the watcher starts and returns at least that position on the next read", async () => {
    const read = async () =>
      (await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items?path=.` })).headers[
        "nido-change-position"
      ];
    const before = await read();
    const base = await listenLocally(app);
    const stream = await openEventStream(`${base}/v1/nests/${nest.id}/events`);
    const started = await stream.readUntil("event: start");
    const position = /"position":"([^"]+)"/.exec(started)?.[1];
    const count = (at: unknown) => Number(String(at).split(":")[1]);
    expect(position).toBeString();
    expect(count(before)).toBeLessThan(count(position));
    expect(count(await read())).toBeGreaterThanOrEqual(count(position));
    expect(String(before).split(":")[0]).toBe(position!.split(":")[0]!);
  });

  test("is 404 for an unknown Nest and refuses a host that isn't local", async () => {
    const unknown = await app.inject({ method: "GET", url: "/v1/nests/no-such-nest/events" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: { code: "nest-not-found" } });
    const foreign = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/events`,
      headers: { host: "evil.example" },
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});

describe("while a Nest is watched", () => {
  test("Projects walk the Nest once a change is newer than the catalog", async () => {
    await refreshNestCatalog(nest.path, { source: "startup" });
    const { stream } = await watch();
    await createProject(nest.path, "projects/new-project");
    await stream.readUntil('"path":"projects"');
    const response = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/projects` });
    const projects: ProjectList = response.json();
    expect(projects.items.map((item) => item.path)).toContain("projects/new-project");
  });

  test("an item given an ID is found by it at once", async () => {
    await watch();
    const byPath = async (): Promise<ItemSummary> =>
      (
        await app.inject({
          method: "GET",
          url: `/v1/nests/${nest.id}/items/by-path?path=inbox%2Fnotes.log`,
        })
      ).json();
    expect((await byPath()).id).toBeNull();
    const identified = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/identify`,
      payload: { path: "inbox/notes.log" },
    });
    const { id }: EnsuredItemId = identified.json();
    expect((await byPath()).id).toBe(id);
    expect((await app.inject({ method: "GET", url: `/v1/items/${id}` })).statusCode).toBe(200);
  });
});

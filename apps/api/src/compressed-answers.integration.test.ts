import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { MIN_COMPRESSED_BYTES } from "./compressed-answers.js";
import { listenLocally, openEventStream } from "./testing/event-stream.js";

let dir = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-compressed-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath: home.homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url, headers });

describe("JSON answers", () => {
  test("go gzipped, with the same JSON, to a browser that accepts gzip", async () => {
    const url = `/v1/nests/${nest.id}/pages`;
    const plain = await get(url);
    expect(plain.rawPayload.length).toBeGreaterThanOrEqual(MIN_COMPRESSED_BYTES);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.headers.vary).toBe("Accept-Encoding");

    const gzipped = await get(url, { "accept-encoding": "gzip, deflate, br" });
    expect(gzipped.statusCode).toBe(200);
    expect(gzipped.headers["content-encoding"]).toBe("gzip");
    expect(gzipped.headers["content-type"]).toStartWith("application/json");
    expect(gzipped.headers.vary).toBe("Accept-Encoding");
    expect(gzipped.headers["content-length"]).toBe(String(gzipped.rawPayload.length));
    expect(gzipped.rawPayload.length).toBeLessThan(plain.rawPayload.length);
    expect(JSON.parse(gunzipSync(gzipped.rawPayload).toString("utf8"))).toEqual(plain.json());
  });

  test("stay as they are when small, or when gzip is refused", async () => {
    const small = await get("/v1/nests", { "accept-encoding": "gzip" });
    expect(small.rawPayload.length).toBeLessThan(MIN_COMPRESSED_BYTES);
    expect(small.headers["content-encoding"]).toBeUndefined();
    expect(small.headers.vary).toBeUndefined();
    const url = `/v1/nests/${nest.id}/pages`;
    const refused = await get(url, { "accept-encoding": "gzip;q=0" });
    expect(refused.headers["content-encoding"]).toBeUndefined();
    expect(refused.json()).toEqual((await get(url)).json());
  });

  test("a live-update stream isn't compressed, and its events arrive at once", async () => {
    const base = await listenLocally(app);
    const stream = await openEventStream(`${base}/v1/nests/${nest.id}/events`, {
      "accept-encoding": "gzip, br",
    });
    expect(stream.response.headers.get("content-encoding")).toBeNull();
    await stream.readUntil("retry:");
    const created = await fetch(`${base}/v1/nests/${nest.id}/items/identify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "inbox/quick-note.md" }),
    });
    expect(created.status).toBe(200);
    expect(await stream.readUntil('"path":"inbox"')).toContain("event: change\n");
    await stream.cancel();
  });
});

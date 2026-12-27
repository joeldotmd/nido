import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

const INDEX = "<!doctype html><title>Nido</title>";
const SCRIPT = "console.log('nido');";
const SECRET = "outside the build";

let dir = "";
let homePath = "";
let webAppPath = "";
const apps: FastifyInstance[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-web-app-"));
  ({ homePath } = await buildSampleHome(join(dir, "home"), { variant: "demo" }));
  // A small stand-in for `apps/web/dist`, with a file beside it that must never be served.
  webAppPath = join(dir, "dist");
  await mkdir(join(webAppPath, "assets"), { recursive: true });
  await writeFile(join(webAppPath, "index.html"), INDEX, "utf8");
  await writeFile(join(webAppPath, "assets", "index-Ab12Cd34.js"), SCRIPT, "utf8");
  await writeFile(join(dir, "secret.txt"), SECRET, "utf8");
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  await rm(dir, { recursive: true, force: true });
});

async function start(options: { webAppPath?: string } = { webAppPath }) {
  const app = await createSignedInApp({ homePath, ...options });
  apps.push(app);
  return app;
}

const get = (app: FastifyInstance, url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url, headers: { host: "127.0.0.1:6436", ...headers } });

describe("the built Web app", () => {
  test("answers index.html, uncached, for / and for any address outside /v1", async () => {
    const app = await start();
    for (const url of ["/", "/n/Personal-0190/p/syntax-tour-abc?mode=source", "/no/such/page"]) {
      const response = await get(app, url);
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toStartWith("text/html");
      expect(response.headers["cache-control"]).toBe("no-cache");
      expect(response.body).toBe(INDEX);
    }
  });

  test("answers a JSON 404, not index.html, for a missing file in /assets", async () => {
    const app = await start();
    const folder = await get(app, "/assets?x=1");
    expect(folder.statusCode).toBe(301);
    expect(folder.headers.location).toBe("/assets/?x=1");
    for (const url of ["/assets/", "/assets/index-Old00000.js", "/assets/nested/chunk.js?v=1"]) {
      const response = await get(app, url);
      expect(response.statusCode).toBe(404);
      expect(response.headers["content-type"]).toStartWith("application/json");
      expect(JSON.parse(response.body)).toEqual({
        message: `Route GET:${url} not found`,
        error: "Not Found",
        statusCode: 404,
      });
    }
  });

  test("serves a hashed file with a long cache", async () => {
    const app = await start();
    const response = await get(app, "/assets/index-Ab12Cd34.js");
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("javascript");
    expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(response.body).toBe(SCRIPT);
  });

  test("sends a script's compressed copy to a browser that accepts it", async () => {
    const script = join(webAppPath, "assets", "index-Ab12Cd34.js");
    await writeFile(`${script}.br`, brotliCompressSync(SCRIPT));
    await writeFile(`${script}.gz`, gzipSync(SCRIPT));
    const app = await start();
    const url = "/assets/index-Ab12Cd34.js";
    const decoders = { br: brotliDecompressSync, gzip: gunzipSync };
    for (const [accept, encoding] of [
      ["gzip, deflate, br", "br"],
      ["gzip", "gzip"],
    ] as const) {
      const response = await get(app, url, { "accept-encoding": accept });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-encoding"]).toBe(encoding);
      expect(response.headers["content-type"]).toContain("javascript");
      expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
      expect(String(response.headers.vary).toLowerCase()).toBe("accept-encoding");
      expect(decoders[encoding](response.rawPayload).toString("utf8")).toBe(SCRIPT);
    }
    const plain = await get(app, url);
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.body).toBe(SCRIPT);
    const page = await get(app, "/n/Personal", { "accept-encoding": "gzip, br" });
    expect(page.headers["content-encoding"]).toBeUndefined();
    expect(page.headers["cache-control"]).toBe("no-cache");
    expect(page.body).toBe(INDEX);
  });

  test("keeps /v1 as it was: the routes, and the same JSON 404 for an unknown address", async () => {
    const app = await start();
    const withoutWebApp = await start({});
    expect((await get(app, "/v1/settings")).statusCode).toBe(200);
    for (const url of ["/v1/nope", "/v1", "/v1/nests/nope/content/nope?path=."]) {
      const response = await get(app, url);
      expect(response.statusCode).toBe(404);
      expect(response.headers["content-type"]).toStartWith("application/json");
      expect(response.json()).toEqual((await get(withoutWebApp, url)).json());
    }
  });

  test("refuses a file request from an untrusted Host or Origin", async () => {
    const app = await start();
    const untrusted: Record<string, string>[] = [
      { host: "evil.example" },
      { host: "127.0.0.1:6436", origin: "http://evil.example" },
    ];
    for (const headers of untrusted) {
      for (const url of ["/", "/assets/index-Ab12Cd34.js", "/n/Personal"]) {
        const response = await get(app, url, headers);
        expect(response.statusCode).toBe(403);
        expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
      }
    }
  });

  test("never answers a file from outside its folder", async () => {
    const app = await start();
    for (const url of [
      "/../secret.txt",
      "/assets/../../secret.txt",
      "/%2e%2e/secret.txt",
      "/assets/%2e%2e%2f%2e%2e%2fsecret.txt",
      "/..%2fsecret.txt",
      "/..%5csecret.txt",
    ]) {
      const response = await get(app, url);
      expect(response.body).not.toContain(SECRET);
    }
  });

  test("without a Web app, only /v1 answers", async () => {
    const app = await start({});
    expect((await get(app, "/v1/settings")).statusCode).toBe(200);
    for (const url of ["/", "/index.html", "/assets/index-Ab12Cd34.js", "/n/Personal"]) {
      expect((await get(app, url)).statusCode).toBe(404);
    }
  });

  test("fails to start with a plain error when the folder has no build", async () => {
    const empty = join(dir, "empty");
    await mkdir(empty);
    for (const path of [empty, join(dir, "missing")]) {
      await expect(createSignedInApp({ homePath, webAppPath: path })).rejects.toThrow(
        `Unable to serve the Web app: no build in \`${path}\`. Run \`bun run build:web\` first.`,
      );
    }
  });
});

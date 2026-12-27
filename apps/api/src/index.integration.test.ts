import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId, createNidoPageDocument, parseTrustedHosts, readContent } from "@nido/core";
import type { FastifyInstance } from "fastify";
import type { CreateApiAppOptions } from "./app.js";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { listenLocally, openEventStream } from "./testing/event-stream.js";

describe("@nido/api", () => {
  type TestHome = {
    root: string;
    nestId: string;
    app: FastifyInstance;
  };

  let testHome: TestHome | undefined;

  afterEach(async () => {
    if (!testHome) return;
    await testHome.app.close();
    await rm(testHome.root, { recursive: true, force: true });
    testHome = undefined;
  });

  async function setupHome(options: Omit<CreateApiAppOptions, "homePath"> = {}): Promise<TestHome> {
    const root = await mkdtemp(join(tmpdir(), "nido-api-"));
    const nestId = createId();
    const nestRoot = join(root, "nests", "personal");
    await mkdir(join(root, ".nido"), { recursive: true });
    await mkdir(join(nestRoot, ".nido"), { recursive: true });
    await mkdir(join(nestRoot, "project"), { recursive: true });
    await mkdir(join(nestRoot, "deep", "child"), { recursive: true });
    await writeFile(
      join(root, ".nido", "home.json"),
      JSON.stringify({
        version: 1,
        nests: [{ id: nestId, slug: "personal", path: "nests/personal" }],
      }),
      "utf8",
    );
    await writeFile(
      join(nestRoot, ".nido", "nest.json"),
      JSON.stringify({
        version: 1,
        id: nestId,
        displayName: "Personal",
        purpose: "personal",
      }),
      "utf8",
    );
    await writeFile(
      join(nestRoot, "project", "page.md"),
      createNidoPageDocument(nestId, "# Project\n\nHello\n"),
      "utf8",
    );
    await writeFile(join(nestRoot, ".env"), "PORT=3000\n", "utf8");
    const app = await createSignedInApp({ ...options, homePath: root });
    testHome = { root, nestId, app };
    return testHome;
  }

  it("fails app creation when the configured Nido Home is not registered", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-api-invalid-home-"));
    try {
      await expect(createSignedInApp({ homePath: root })).rejects.toThrow(
        "Nido Home metadata is missing",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reads normalized Page and owner-visible text content through Core", async () => {
    const { app, nestId } = await setupHome();

    const page = await app.inject({
      method: "GET",
      url: `/v1/nests/${nestId}/content/read?path=project`,
    });
    expect(page.statusCode).toBe(200);
    expect(page.json()).toMatchObject({
      kind: "page",
      body: "# Project\n\nHello\n",
      node: { path: "project", representation: "page-container" },
    });

    const env = await app.inject({
      method: "GET",
      url: `/v1/nests/${nestId}/content/read?path=.env`,
    });
    expect(env.statusCode).toBe(200);
    expect(env.json()).toMatchObject({
      kind: "file",
      content: { kind: "text", text: "PORT=3000\n" },
    });
  });

  it("reads an item in the trash, and names one trashed from a live item's path", async () => {
    const { app, nestId, root } = await setupHome();
    const nestRoot = join(root, "nests", "personal");
    await writeFile(join(nestRoot, "deep", "child", "notes.txt"), "First\n");
    const read = (path: string) =>
      app.inject({ method: "GET", url: `/v1/nests/${nestId}/content/read?path=${path}` });
    const trash = (path: string) =>
      app.inject({ method: "POST", url: `/v1/nests/${nestId}/trash`, payload: { path } });

    const live = await read("project");
    expect(live.json()).toEqual(JSON.parse(JSON.stringify(await readContent(nestRoot, "project"))));

    expect((await trash("deep/child/notes.txt")).statusCode).toBe(200);
    const trashed = await read("deep/child/notes.txt");
    expect(trashed.statusCode).toBe(200);
    expect(trashed.json()).toMatchObject({
      kind: "file",
      node: { path: "deep/child/notes.txt" },
      content: { kind: "text", text: "First\n" },
      trash: { path: "deep/child/notes.txt", expiresAt: expect.any(String) },
    });

    await writeFile(join(nestRoot, "deep", "child", "notes.txt"), "Second\n");
    const twin = await read("deep/child/notes.txt");
    expect(twin.json()).toMatchObject({
      content: { kind: "text", text: "Second\n" },
      trashedAtPath: [{ path: "deep/child/notes.txt" }],
    });
    expect(twin.json()).not.toHaveProperty("trash");

    expect((await trash("deep")).statusCode).toBe(200);
    const inside = await read("deep/child");
    expect(inside.statusCode).toBe(409);
    expect(inside.json<unknown>()).toEqual({
      error: {
        code: "inside-trashed-folder",
        message: "Unable to read `deep/child`: it's inside `deep`, which is in the trash.",
      },
    });
  });

  it("exposes inspect/list/tree through the same registered Nest boundary", async () => {
    const { app, nestId } = await setupHome();
    for (const action of ["inspect", "list", "tree"]) {
      const response = await app.inject({
        method: "GET",
        url: `/v1/nests/${nestId}/content/${action}?path=.`,
      });
      expect(response.statusCode).toBe(200);
    }
  });

  it("returns tree traversal summary and maps bounded traversal controls", async () => {
    const { app, nestId } = await setupHome();
    const response = await app.inject({
      method: "GET",
      url: `/v1/nests/${nestId}/content/tree?path=.&depth=1&maxEntries=50&hideGitIgnored=false&internal=true`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      tree: { entry: { path: "." } },
      summary: {
        maxDepth: 1,
        maxEntries: 50,
        truncatedByDepth: true,
      },
    });
    expect(response.body).toContain('"path":".nido"');
  });

  it("rejects invalid tree traversal controls at the HTTP boundary", async () => {
    const { app, nestId } = await setupHome();
    for (const query of ["depth=-1", "maxEntries=0"]) {
      const response = await app.inject({
        method: "GET",
        url: `/v1/nests/${nestId}/content/tree?path=.&${query}`,
      });
      expect(response.statusCode).toBe(400);
      const body: unknown = JSON.parse(response.body);
      expect(body).toEqual({
        error: { code: "invalid-request", message: "Invalid request." },
      });
    }
  });

  it("rejects unknown Nests and paths outside the registered Nest", async () => {
    const { app, nestId } = await setupHome();

    const unknownNest = await app.inject({
      method: "GET",
      url: `/v1/nests/${createId()}/content/read?path=.`,
    });
    expect(unknownNest.statusCode).toBe(404);
    const unknownNestBody: unknown = JSON.parse(unknownNest.body);
    expect(unknownNestBody).toEqual({ error: { code: "nest-not-found" } });

    const outside = await app.inject({
      method: "GET",
      url: `/v1/nests/${nestId}/content/read?path=../outside.txt`,
    });
    expect(outside.statusCode).toBe(400);
    expect(outside.json()).toMatchObject({ error: { code: "outside-root" } });
  });

  it("refuses requests whose Host or Origin isn't this computer", async () => {
    const { app } = await setupHome();
    for (const headers of [
      { host: "evil.example" },
      { host: "localhost.evil.example:3001" },
      { host: "127.0.0.1:3001", origin: "http://evil.example" },
      { host: "127.0.0.1:3001", origin: "null" },
    ]) {
      const response = await app.inject({ method: "GET", url: "/v1/nests", headers });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
    }
    for (const headers of [
      { host: "127.0.0.1:3001" },
      { host: "localhost:5173", origin: "http://localhost:5173" },
      { host: "[::1]:3001" },
    ]) {
      const response = await app.inject({ method: "GET", url: "/v1/health", headers });
      expect(response.statusCode).toBe(200);
    }
    expect(parseTrustedHosts(undefined)).toEqual([]);
    expect(parseTrustedHosts(" , ")).toEqual([]);
  });

  it("also accepts the owner's trusted hostnames, exactly", async () => {
    const { app } = await setupHome({ trustedHosts: parseTrustedHosts(" Nido.Example.com , ") });
    for (const headers of [
      { host: "nido.example.com" },
      { host: "NIDO.example.com:8443", origin: "https://nido.example.com" },
      { host: "127.0.0.1:3001", origin: "http://nido.example.com:5173" },
    ]) {
      const response = await app.inject({ method: "GET", url: "/v1/health", headers });
      expect(response.statusCode).toBe(200);
    }
    for (const headers of [
      { host: "nido.example.com.evil.example" },
      { host: "evil.nido.example.com" },
      { host: "nido.example.com", origin: "https://evil.nido.example.com" },
      { host: "evil.example" },
    ]) {
      const response = await app.inject({ method: "GET", url: "/v1/nests", headers });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
    }
  });

  it("accepts a domain and its subdomains for a trusted entry that starts with a dot", async () => {
    const { app } = await setupHome({ trustedHosts: parseTrustedHosts(" .Example.com ") });
    for (const headers of [
      { host: "example.com" },
      { host: "nido.example.com" },
      { host: "a.b.example.com:8443" },
      { host: "127.0.0.1:3001", origin: "https://storybook.example.com" },
    ]) {
      const response = await app.inject({ method: "GET", url: "/v1/health", headers });
      expect(response.statusCode).toBe(200);
    }
    for (const headers of [
      { host: "example.com.evil.example" },
      { host: "evilexample.com" },
      { host: "example.org" },
      { host: "nido.example.com", origin: "https://evilexample.com" },
    ]) {
      const response = await app.inject({ method: "GET", url: "/v1/nests", headers });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
    }
  });

  it("reads and saves settings through Core", async () => {
    const { app, root } = await setupHome();
    const settingsPath = join(root, ".nido", "settings", "settings.json");

    const initial = await app.inject({ method: "GET", url: "/v1/settings" });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      status: "missing",
      values: { "appearance.theme": "nido-light" },
    });

    const saved = await app.inject({
      method: "PATCH",
      url: "/v1/settings",
      payload: { set: { "appearance.theme": "nido-dark" } },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      status: "ok",
      values: { "appearance.theme": "nido-dark" },
    });
    expect(saved.body).not.toContain(root);
    expect(await readFile(settingsPath, "utf8")).toBe('{\n  "appearance.theme": "nido-dark"\n}\n');
  });

  it("saves one icon override entry and keeps the others", async () => {
    const { app, root } = await setupHome();
    const settingsPath = join(root, ".nido", "settings", "settings.json");
    await mkdir(join(root, ".nido", "settings"), { recursive: true });
    await writeFile(
      settingsPath,
      '{\n  "appearance.iconOverrides": {\n    // mine\n    "nido-default": { "ui.search": { "library": "lucide", "name": "Search" } }\n  }\n}\n',
      "utf8",
    );
    const iconOverride = {
      theme: "nido-default",
      role: "ui.home",
      icon: { library: "lucide", name: "House" },
    };

    const saved = await app.inject({
      method: "PATCH",
      url: "/v1/settings",
      payload: { iconOverride },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      values: {
        "appearance.iconOverrides": {
          "nido-default": {
            "ui.search": { library: "lucide", name: "Search" },
            "ui.home": { library: "lucide", name: "House" },
          },
        },
      },
    });
    expect(await readFile(settingsPath, "utf8")).toContain("// mine");

    const both = await app.inject({
      method: "PATCH",
      url: "/v1/settings",
      payload: { iconOverride, unset: ["appearance.iconOverrides"] },
    });
    expect(both.statusCode).toBe(400);
    expect(both.json()).toMatchObject({ error: { code: "invalid-edit" } });
  });

  it("maps refused settings changes to 400 and 409", async () => {
    const { app, root } = await setupHome();
    const patch = (payload: string, contentType = "application/json") =>
      app.inject({
        method: "PATCH",
        url: "/v1/settings",
        headers: { "content-type": contentType },
        payload,
      });

    const invalidValue = await patch('{"set":{"appearance.theme":"dark"}}');
    expect(invalidValue.statusCode).toBe(400);
    expect(invalidValue.json()).toMatchObject({ error: { code: "invalid-edit" } });

    await mkdir(join(root, ".nido", "settings"), { recursive: true });
    await writeFile(join(root, ".nido", "settings", "settings.json"), "{ oops", "utf8");
    const broken = await patch('{"set":{"appearance.theme":"nido-dark"}}');
    expect(broken.statusCode).toBe(409);
    expect(broken.json()).toMatchObject({ error: { code: "settings-file-invalid" } });
    expect(broken.body).not.toContain(root);
  });

  it("explains request errors Fastify rejects", async () => {
    const { app } = await setupHome();
    const patch = (payload: string, contentType: string) =>
      app.inject({
        method: "PATCH",
        url: "/v1/settings",
        headers: { "content-type": contentType },
        payload,
      });
    const invalidRequest = {
      error: { code: "invalid-request", message: "Invalid request." },
    };

    const malformed = await patch("{", "application/json");
    expect(malformed.statusCode).toBe(400);
    const malformedBody: unknown = JSON.parse(malformed.body);
    expect(malformedBody).toEqual(invalidRequest);

    const xml = await patch("<set/>", "application/xml");
    expect(xml.statusCode).toBe(415);
    const xmlBody: unknown = JSON.parse(xml.body);
    expect(xmlBody).toEqual(invalidRequest);
  });

  it("streams a settings snapshot on connect and after every change", async () => {
    const { app } = await setupHome();
    const base = await listenLocally(app);
    const stream = await openEventStream(`${base}/v1/settings/events`);
    expect(stream.response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");

    const opened = await stream.readUntil('"status":"missing"');
    expect(opened).toStartWith("retry: 2000\n\n");
    expect(opened).toContain("event: snapshot\n");

    const saved = await fetch(`${base}/v1/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ set: { "appearance.theme": "nido-dark" } }),
    });
    expect(saved.status).toBe(200);
    const changed = await stream.readUntil('"appearance.theme":"nido-dark"');
    expect(changed).toMatch(/id: [0-9a-f]{64}\nevent: snapshot\n/);
    // `afterEach` closes the app; that must end this open stream instead of hanging.
  });
});

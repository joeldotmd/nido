import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { updateSettings, type AudioDetails, type TextRead, type VideoCaptions } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

const MB = 1_048_576;
let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-files-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  await writeFile(join(nest.path, "inbox/digits.txt"), "0123456789");
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const raw = (path: string, headers: Record<string, string> = {}, query = "") =>
  app.inject({
    method: "GET",
    url: `/v1/nests/${nest.id}/raw?path=${encodeURIComponent(path)}${query}`,
    headers,
  });

const sealed = (path: string, method: "GET" | "HEAD" = "GET") =>
  app.inject({
    method,
    url: `/v1/nests/${nest.id}/html-preview?path=${encodeURIComponent(path)}`,
  });

const text = (path: string, query = "", nestId = nest.id) =>
  app.inject({
    method: "GET",
    url: `/v1/nests/${nestId}/items/text?path=${encodeURIComponent(path)}${query}`,
  });

const itemAnswer = (route: string, path: string) =>
  app.inject({
    method: "GET",
    url: `/v1/nests/${nest.id}/items/${route}?path=${encodeURIComponent(path)}`,
  });

const SONG = "resources/samples/song.mp3";

describe("GET /v1/nests/:nestId/raw", () => {
  test("serves the whole file with its caching and safety headers", async () => {
    const response = await raw("inbox/digits.txt");
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("0123456789");
    expect(response.headers).toMatchObject({
      "content-type": "text/plain",
      "content-length": "10",
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      "cache-control": "no-cache",
      "content-security-policy": "sandbox",
      "cross-origin-resource-policy": "same-origin",
    });
    expect(response.headers.etag).toMatch(/^"10:\d+"$/);
    expect(new Date(String(response.headers["last-modified"])).getTime()).not.toBeNaN();
    expect(response.headers["content-disposition"]).toBeUndefined();
  });

  test("serves one range with 206, and several ranges as the whole file", async () => {
    const partial = await raw("inbox/digits.txt", { range: "bytes=2-4" });
    expect(partial.statusCode).toBe(206);
    expect(partial.body).toBe("234");
    expect(partial.headers).toMatchObject({
      "content-range": "bytes 2-4/10",
      "content-length": "3",
    });
    const suffix = await raw("inbox/digits.txt", { range: "bytes=-3" });
    expect(suffix.body).toBe("789");
    expect(suffix.headers["content-range"]).toBe("bytes 7-9/10");

    const pastTheEnd = await raw("inbox/digits.txt", { range: "bytes=8-99999999999999999999" });
    expect(pastTheEnd.statusCode).toBe(206);
    expect(pastTheEnd.headers["content-range"]).toBe("bytes 8-9/10");

    const several = await raw("inbox/digits.txt", { range: "bytes=0-1, 4-5" });
    expect(several.statusCode).toBe(200);
    expect(several.body).toBe("0123456789");
    expect(several.headers["content-range"]).toBeUndefined();
  });

  test("is 416 invalid-range for a range it can't serve or read", async () => {
    for (const range of ["bytes=10-", "bytes=5-4", "bytes=a-b"]) {
      const response = await raw("inbox/digits.txt", { range });
      expect(response.statusCode).toBe(416);
      expect(response.headers).toMatchObject({
        "content-range": "bytes */10",
        "accept-ranges": "bytes",
        "x-content-type-options": "nosniff",
        "cache-control": "no-cache",
      });
      expect(response.json()).toMatchObject({ error: { code: "invalid-range" } });
      expect(response.body).not.toContain(dir);
    }
  });

  test("keeps SVG and HTML from running, and leaves PDF unsandboxed", async () => {
    const svg = await raw("resources/samples/sample.svg");
    expect(svg.headers).toMatchObject({
      "content-type": "image/svg+xml",
      "content-security-policy":
        "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    });
    const html = await raw("resources/samples/sample.html");
    expect(html.headers).toMatchObject({
      "content-type": "text/plain; charset=utf-8",
      "content-security-policy": "sandbox",
    });
    const pdf = await raw("resources/samples/sample.pdf");
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.headers["content-security-policy"]).not.toContain("sandbox");
    const image = await raw("resources/samples/sample.png");
    expect(image.headers).toMatchObject({
      "content-type": "image/png",
      "content-security-policy": "sandbox",
    });
  });

  test("download=1 saves the file under its encoded name", async () => {
    await writeFile(join(nest.path, "inbox/it's (é).txt"), "x");
    const response = await raw("inbox/it's (é).txt", {}, "&download=1");
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("x");
    expect(response.headers["content-disposition"]).toBe(
      "attachment; filename*=UTF-8''it%27s%20%28%C3%A9%29.txt",
    );
    expect((await raw("inbox/digits.txt", {}, "&download=yes")).statusCode).toBe(400);
  });

  test("is 404 for a missing file or Nest, and 400 outside the Nest, for a folder or no path", async () => {
    const missing = await raw("inbox/nothing.txt");
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: "not-found" } });
    const outside = await raw("../elsewhere.txt");
    expect(outside.statusCode).toBe(400);
    expect(outside.json()).toMatchObject({ error: { code: "outside-root" } });
    expect(outside.body).not.toContain(dir);
    expect((await raw("inbox")).statusCode).toBe(400);
    const none = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/raw` });
    expect(none.json()).toMatchObject({ error: { code: "invalid-request" } });
    const unknown = await app.inject({ method: "GET", url: "/v1/nests/no-such-nest/raw?path=x" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toMatchObject({ error: { code: "nest-not-found" } });
  });

  test("answers HEAD with the headers alone", async () => {
    const response = await app.inject({
      method: "HEAD",
      url: `/v1/nests/${nest.id}/raw?path=inbox/digits.txt`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("");
    expect(response.headers).toMatchObject({ "content-length": "10", "accept-ranges": "bytes" });
  });

  test("refuses a host that isn't local", async () => {
    const response = await raw("inbox/digits.txt", { host: "evil.example" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});

describe("GET /v1/nests/:nestId/html-preview", () => {
  const SAMPLE = "resources/samples/sample.html";

  test("serves an HTML file as a sealed page: opaque origin, no requests out, no forms", async () => {
    const response = await sealed(SAMPLE);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("<h1>Sample</h1>");
    expect(response.headers).toMatchObject({
      "content-type": "text/html",
      "content-security-policy":
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "no-store",
    });
    // Never `allow-same-origin`, which would hand the page Nido's origin.
    expect(response.headers["content-security-policy"]).not.toContain("allow-same-origin");
  });

  test("blocks the file's scripts with preview.htmlScripts set to block", async () => {
    await updateSettings(homePath, { set: { "preview.htmlScripts": "block" } });
    const response = await sealed(SAMPLE);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-security-policy"]).toBe(
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'",
    );
  });

  test("blocks the file's scripts while settings.json can't be read", async () => {
    await mkdir(join(homePath, ".nido", "settings"), { recursive: true });
    await writeFile(join(homePath, ".nido", "settings", "settings.json"), "{ not json");
    const response = await sealed(SAMPLE);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-security-policy"]).toMatch(/^sandbox;/);
  });

  test("answers HEAD with the headers alone", async () => {
    const response = await sealed(SAMPLE, "HEAD");
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("");
    expect(response.headers["content-security-policy"]).toContain("sandbox");
  });

  test("refuses anything that isn't an HTML file", async () => {
    for (const path of ["resources/samples/sample.svg", "inbox/digits.txt"]) {
      const response = await sealed(path);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "not-readable" } });
    }
  });

  test("checks access as the raw route does", async () => {
    expect((await sealed("inbox/nothing.html")).statusCode).toBe(404);
    const outside = await sealed("../elsewhere.html");
    expect(outside.json()).toMatchObject({ error: { code: "outside-root" } });
    expect(outside.body).not.toContain(dir);
    const unknown = await app.inject({
      method: "GET",
      url: "/v1/nests/no-such-nest/html-preview?path=x.html",
    });
    expect(unknown.json()).toMatchObject({ error: { code: "nest-not-found" } });
    const foreign = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/html-preview?path=${SAMPLE}`,
      headers: { host: "evil.example" },
    });
    expect(foreign.statusCode).toBe(403);
  });

  test("a sealed page's own requests to the API are refused", async () => {
    // Its opaque origin sends `Origin: null`, which the loopback guard refuses, in case a
    // browser ever let a request past the page's policy.
    const response = await app.inject({
      method: "GET",
      url: "/v1/settings",
      headers: { origin: "null" },
    });
    expect(response.statusCode).toBe(403);
  });
});

describe("GET /v1/nests/:nestId/items/text", () => {
  test("reads text, and names binary files", async () => {
    const response = await text("resources/samples/notes.txt");
    expect(response.statusCode).toBe(200);
    const read: TextRead = response.json();
    expect(read).toMatchObject({ kind: "text", text: "Plain text.\n", size: 12 });
    expect((await text("resources/samples/sample.png")).json()).toMatchObject({ kind: "binary" });
  });

  test("takes its limits from the web client's settings and reads a large file when forced", async () => {
    // 6 MB of text is over the 5 MB default.
    const long = "inbox/long.txt";
    await writeFile(join(nest.path, long), "a".repeat(6 * MB));
    const large: TextRead = (await text(long)).json();
    expect(large).toMatchObject({ kind: "large", size: 6 * MB });
    expect((await text(long, "&force=true")).json()).toMatchObject({ kind: "text", size: 6 * MB });

    await updateSettings(homePath, { set: { "source.warnAboveMB": 10 } });
    expect((await text(long)).json()).toMatchObject({ kind: "text" });
    await updateSettings(homePath, {
      set: { "source.warnAboveMB": 1, "source.downloadOnlyAboveMB": 4 },
    });
    expect((await text(long, "&force=true")).json()).toMatchObject({ kind: "too-large" });
  });

  test("names a large binary file before its size limits", async () => {
    // The sample's sparse 6 MB file is all zero bytes.
    const oversized = "resources/samples/oversized.bin";
    expect((await text(oversized)).json()).toMatchObject({ kind: "binary", size: 6 * MB });
    await updateSettings(homePath, {
      set: { "source.warnAboveMB": 1, "source.downloadOnlyAboveMB": 4 },
    });
    expect((await text(oversized)).json()).toMatchObject({ kind: "binary", size: 6 * MB });
  });

  test("is 404 for a missing file or Nest, and 400 outside the Nest or with no path", async () => {
    const missing = await text("inbox/nothing.txt");
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: "not-found" } });
    expect(missing.body).not.toContain(dir);
    expect((await text("inbox/digits.txt", "&force=yes")).statusCode).toBe(400);
    const outside = await text("../elsewhere.txt");
    expect(outside.statusCode).toBe(400);
    expect(outside.body).not.toContain(dir);
    const none = await app.inject({ method: "GET", url: `/v1/nests/${nest.id}/items/text` });
    expect(none.json()).toMatchObject({ error: { code: "invalid-request" } });
    expect((await text("inbox/digits.txt", "", "no-such-nest")).statusCode).toBe(404);
  });
});

describe("GET /v1/nests/:nestId/items/audio-details and audio-cover", () => {
  test("answer a song's details and its cover image", async () => {
    const response = await itemAnswer("audio-details", SONG);
    expect(response.statusCode).toBe(200);
    expect(response.json<AudioDetails>()).toMatchObject({
      title: "Evening Walk",
      artist: "Nido Sample Band",
      album: "Sample Sounds",
      cover: { mediaType: "image/jpeg", size: 5176 },
    });

    const cover = await itemAnswer("audio-cover", SONG);
    expect(cover.statusCode).toBe(200);
    expect(cover.rawPayload.length).toBe(5176);
    expect([...cover.rawPayload.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(cover.headers).toMatchObject({
      "content-type": "image/jpeg",
      "content-length": "5176",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      "cross-origin-resource-policy": "same-origin",
      "cache-control": "no-cache",
    });
    expect(cover.headers.etag).toMatch(/^"53790:\d+:5242880"$/);
  });

  test("answer a file without tags with empty details and no cover", async () => {
    const details = await itemAnswer("audio-details", "resources/samples/sample.ogg");
    expect(details.json<AudioDetails>()).toEqual({
      title: null,
      artist: null,
      album: null,
      durationSeconds: 0.5,
      cover: null,
    });
    const cover = await itemAnswer("audio-cover", "resources/samples/sample.ogg");
    expect(cover.statusCode).toBe(404);
    expect(cover.json()).toMatchObject({ error: { code: "not-found" } });
  });

  test("follow the web client's limits", async () => {
    await updateSettings(homePath, { set: { "preview.coverArtLimitMB": 0.001 } });
    expect((await itemAnswer("audio-details", SONG)).json()).toMatchObject({
      title: "Evening Walk",
      cover: null,
    });
    expect((await itemAnswer("audio-cover", SONG)).statusCode).toBe(404);

    await updateSettings(homePath, { set: { "preview.audioDetailsLimitMB": 0.001 } });
    expect((await itemAnswer("audio-details", SONG)).json()).toMatchObject({ title: null });
  });

  test("answer again after the file changes", async () => {
    const path = join(nest.path, SONG);
    expect((await itemAnswer("audio-details", SONG)).json()).toMatchObject({
      title: "Evening Walk",
    });
    const bytes = await readFile(path);
    bytes.write("Morning", bytes.indexOf("Evening Walk"));
    await writeFile(path, bytes);
    const later = new Date((await stat(path)).mtimeMs + 5_000);
    await utimes(path, later, later);
    expect((await itemAnswer("audio-details", SONG)).json()).toMatchObject({
      title: "Morning Walk",
    });
  });

  test("refuse symlinks, other files, and paths outside the Nest", async () => {
    await symlink("song.mp3", join(nest.path, "resources/samples/song-link.mp3"));
    for (const route of ["audio-details", "audio-cover"]) {
      const link = await itemAnswer(route, "resources/samples/song-link.mp3");
      expect(link.statusCode).toBe(400);
      expect(link.json()).toMatchObject({ error: { code: "outside-root" } });
      const other = await itemAnswer(route, "inbox/digits.txt");
      expect(other.json()).toMatchObject({ error: { code: "not-readable" } });
      expect((await itemAnswer(route, "resources/samples/none.mp3")).statusCode).toBe(404);
      const outside = await itemAnswer(route, "../song.mp3");
      expect(outside.statusCode).toBe(400);
      expect(outside.body).not.toContain(dir);
    }
  });
});

describe("GET /v1/nests/:nestId/items/captions", () => {
  test("answers a video's captions file, served as text/vtt", async () => {
    const response = await itemAnswer("captions", "resources/samples/clip.webm");
    expect(response.statusCode).toBe(200);
    expect(response.json<VideoCaptions>()).toEqual({ path: "resources/samples/clip.vtt" });
    const captions = await raw("resources/samples/clip.vtt");
    expect(captions.headers["content-type"]).toBe("text/vtt");
    expect(captions.body).toStartWith("WEBVTT");
  });

  test("answers null without one, and changes when one is added", async () => {
    const video = "resources/samples/sample.webm";
    expect((await itemAnswer("captions", video)).json<VideoCaptions>()).toEqual({ path: null });
    await copyFile(
      join(nest.path, "resources/samples/clip.vtt"),
      join(nest.path, "resources/samples/sample.vtt"),
    );
    expect((await itemAnswer("captions", video)).json<VideoCaptions>()).toEqual({
      path: "resources/samples/sample.vtt",
    });
  });

  test("refuses symlinks and files that aren't videos", async () => {
    await symlink("clip.webm", join(nest.path, "resources/samples/clip-link.webm"));
    const link = await itemAnswer("captions", "resources/samples/clip-link.webm");
    expect(link.json()).toMatchObject({ error: { code: "outside-root" } });
    const other = await itemAnswer("captions", SONG);
    expect(other.json()).toMatchObject({ error: { code: "not-readable" } });
  });
});

describe("GET /v1/nests/:nestId/archive", () => {
  const archive = (path: string, method: "GET" | "HEAD" = "GET") =>
    app.inject({
      method,
      url: `/v1/nests/${nest.id}/archive?path=${encodeURIComponent(path)}`,
    });

  test("downloads a folder as a zip named after it", async () => {
    const response = await archive("inbox");
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      "content-type": "application/zip",
      "content-disposition": "attachment; filename*=UTF-8''inbox.zip",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    const zip = response.rawPayload;
    expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    // Entry names are stored as plain text in a zip.
    expect(zip.includes("inbox/digits.txt")).toBe(true);
    expect(zip.includes("inbox/quick-note.md")).toBe(true);
  });

  test("answers HEAD with the headers alone", async () => {
    const response = await archive("inbox", "HEAD");
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/zip");
    expect(response.rawPayload.length).toBe(0);
  });

  test("refuses a file, a missing folder and a path outside the Nest", async () => {
    const file = await archive("inbox/digits.txt");
    expect(file.statusCode).toBe(400);
    expect(file.json()).toMatchObject({ error: { code: "not-readable" } });
    expect((await archive("missing")).statusCode).toBe(404);
    expect((await archive("../outside")).json()).toMatchObject({ error: { code: "outside-root" } });
  });
});

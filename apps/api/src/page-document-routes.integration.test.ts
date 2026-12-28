import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PageDocument, PageDocumentUnchanged, PageLinks } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let nest: SampleNest;
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-page-document-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!;
  app = await createSignedInApp({ homePath: home.homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

function document(path: string, nestId = nest.id, unlessRevision?: string) {
  const query: Record<string, string> = { path };
  if (unlessRevision !== undefined) query.unlessRevision = unlessRevision;
  return app.inject({ method: "GET", url: `/v1/nests/${nestId}/items/document`, query });
}

describe("GET /v1/nests/:nestId/items/document", () => {
  test("answers a Page folder's blocks, following a moved Page by its ID", async () => {
    await rename(join(nest.path, "areas/health"), join(nest.path, "areas/fitness"));
    const response = await document("resources/syntax-tour");
    expect(response.statusCode).toBe(200);
    const page = response.json<PageDocument>();
    expect(page.schema).toBe("nido.page-document.v1");
    // The tour's first list item links to `areas/health` with Nido's hidden ID, so the Nest's ID
    // map finds it.
    const item = page.blocks[2]?.children[0]?.data;
    expect(item?.type === "list-item" && item.inline[1]).toMatchObject({
      type: "link",
      link: { kind: "item", nestId: nest.id, path: "areas/fitness" },
    });
  });

  test('answers the file\'s text, and "unchanged" for the revision the reader has', async () => {
    const path = "resources/syntax-tour";
    const page = (await document(path)).json<PageDocument>();
    const text = await readFile(join(nest.path, path, "page.md"), "utf8");
    expect(page).toMatchObject({ text, bom: false, writable: true });

    const unchanged = await document(path, nest.id, page.revision);
    expect(unchanged.statusCode).toBe(200);
    expect(unchanged.json<PageDocumentUnchanged>()).toEqual({
      schema: "nido.page-document.v1",
      unchanged: true,
      revision: page.revision,
    });
    const changed = await document(path, nest.id, "0".repeat(64));
    expect(changed.json<PageDocument>()).toMatchObject({ revision: page.revision, text });
    expect((await document(path, nest.id, "")).statusCode).toBe(400);
  });

  test("answers 400 for what isn't a Page, 404 for nothing there or another Nest", async () => {
    for (const [path, nestId, status, code] of [
      ["resources/samples/notes.txt", nest.id, 400, "not-readable"],
      ["inbox", nest.id, 400, "not-readable"],
      ["nowhere.md", nest.id, 404, "not-found"],
      ["inbox/quick-note.md", "another-nest", 404, "nest-not-found"],
    ] as const) {
      const response = await document(path, nestId);
      expect(response.statusCode, path).toBe(status);
      expect(response.json<{ error: { code: string } }>().error.code, path).toBe(code);
    }
  });

  test("answers 400 without a path", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/v1/nests/${nest.id}/items/document`,
    });
    expect(response.statusCode).toBe(400);
  });
});

function links(path: string, nestId = nest.id) {
  return app.inject({
    method: "GET",
    url: `/v1/nests/${nestId}/items/document/links`,
    query: { path },
  });
}

describe("GET /v1/nests/:nestId/items/document/links", () => {
  test("answers where the document's links go now, following a moved Page by its ID", async () => {
    const path = "resources/syntax-tour";
    const page = (await document(path)).json<PageDocument>();
    const first = await links(path);
    expect(first.statusCode).toBe(200);
    const before = first.json<PageLinks>();
    expect(before).toMatchObject({ schema: "nido.page-links.v1", revision: page.revision });
    expect(before.links[0]).toMatchObject({
      link: {
        kind: "item",
        nestId: nest.id,
        path: "areas/health",
        id: nest.pageIds["areas/health"],
      },
    });

    // Moved after the first read, so the answer can't come from what that read kept.
    await rename(join(nest.path, "areas/health"), join(nest.path, "areas/fitness"));
    const after = (await links(path)).json<PageLinks>();
    expect(after.revision).toBe(page.revision);
    expect(after.links.map(({ range }) => range)).toEqual(before.links.map(({ range }) => range));
    expect(after.links[0]).toMatchObject({ link: { kind: "item", path: "areas/fitness" } });
  });

  test("a missing target reads as found once it's made", async () => {
    await writeFile(join(nest.path, "inbox/waits.md"), "[[later]]\n");
    expect((await links("inbox/waits.md")).json<PageLinks>().links).toMatchObject([
      { link: { kind: "broken", reason: "not-found" } },
    ]);
    await writeFile(join(nest.path, "inbox/later.md"), "# Later\n");
    expect((await links("inbox/waits.md")).json<PageLinks>().links).toMatchObject([
      { link: { kind: "item", path: "inbox/later.md" } },
    ]);
  });

  test("refuses what the document route refuses, with the same answer", async () => {
    const refusals: { path: string; nestId: string }[] = [
      { path: "resources/samples/notes.txt", nestId: nest.id },
      { path: "inbox", nestId: nest.id },
      { path: "../outside.md", nestId: nest.id },
      { path: "nowhere.md", nestId: nest.id },
      { path: "inbox/quick-note.md", nestId: "another-nest" },
      { path: "", nestId: nest.id },
    ];
    for (const { path, nestId } of refusals) {
      const refused = await document(path, nestId);
      const response = await links(path, nestId);
      expect(refused.statusCode, path).toBeGreaterThanOrEqual(400);
      expect(response.statusCode, path).toBe(refused.statusCode);
      expect(response.json(), path).toEqual(refused.json());
    }
  });
});

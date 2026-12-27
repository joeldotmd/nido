import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createId,
  moveToTrash,
  updateSettings,
  type ItemListing,
  type ItemSummary,
  type PageDocument,
  type PageLinks,
  type TextRead,
  type TrashEntry,
} from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let homePath = "";
let nest: SampleNest;
let app: FastifyInstance;
/** `inbox/trip`, a Page folder with a picture inside, linking to it and to a live file. */
let trip: TrashEntry;

const PAGE = "# Trip\n\n![photo](photo.png)\n\n[budget](../budget.txt)\n\n[notes](notes.txt)\n";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-entry-read-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
  await mkdir(join(nest.path, "inbox/trip"));
  await writeFile(join(nest.path, "inbox/trip/page.md"), PAGE);
  await writeFile(join(nest.path, "inbox/trip/photo.png"), "picture");
  await writeFile(join(nest.path, "inbox/trip/notes.txt"), "trip notes");
  await writeFile(join(nest.path, "inbox/budget.txt"), "budget");
  trip = await moveToTrash(nest.path, "inbox/trip", { authority: "local-api" });
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (route: string, query: Record<string, string>) =>
  app.inject({ method: "GET", url: `/v1/nests/${nest.id}${route}`, query });

describe("reads with `entry`", () => {
  test("by path, the trashed item's summary where it was", async () => {
    const response = await get("/items/by-path", { path: "inbox/trip", entry: trip.id });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain(dir);
    expect(response.json<ItemSummary>()).toMatchObject({
      path: "inbox/trip",
      name: "trip",
      kind: "page",
    });
  });

  test("lists a trashed folder's items where they were, with Hide Git-ignored files on", async () => {
    // The trash's own `.gitignore` would hide everything in it.
    await updateSettings(homePath, { set: { "files.hideGitIgnored": true }, client: "web" });
    const response = await get("/items", { path: "inbox/trip", entry: trip.id });
    expect(response.statusCode).toBe(200);
    const listing = response.json<ItemListing>();
    expect(listing.parent.path).toBe("inbox/trip");
    expect(listing.items.map((item) => item.path).sort()).toEqual([
      "inbox/trip/notes.txt",
      "inbox/trip/photo.png",
    ]);
  });

  test("gives a file's bytes and text from the entry", async () => {
    const raw = await get("/raw", { path: "inbox/trip/photo.png", entry: trip.id });
    expect(raw.statusCode).toBe(200);
    expect(raw.body).toBe("picture");
    const text = await get("/items/text", { path: "inbox/trip/notes.txt", entry: trip.id });
    expect(text.json<TextRead>()).toMatchObject({ kind: "text", text: "trip notes" });
  });

  test("reads the Page from the entry, never writable, its links resolved from where it was", async () => {
    const response = await get("/items/document", { path: "inbox/trip", entry: trip.id });
    expect(response.statusCode).toBe(200);
    const page = response.json<PageDocument>();
    expect(page).toMatchObject({ text: PAGE, writable: false });

    const links = await get("/items/document/links", { path: "inbox/trip", entry: trip.id });
    const targets = links.json<PageLinks>().links.map(({ link }) => link);
    expect(targets).toEqual([
      // Inside the trashed Page: found in the entry.
      expect.objectContaining({ kind: "item", path: "inbox/trip/photo.png" }),
      // Elsewhere in the Nest: found live.
      expect.objectContaining({ kind: "item", path: "inbox/budget.txt" }),
      expect.objectContaining({ kind: "item", path: "inbox/trip/notes.txt" }),
    ]);
  });

  test("resolves the links when the folder it was in is gone", async () => {
    await rm(join(nest.path, "inbox"), { recursive: true });
    const links = await get("/items/document/links", { path: "inbox/trip", entry: trip.id });
    expect(links.statusCode).toBe(200);
    expect(links.json<PageLinks>().links.map(({ link }) => link.kind)).toEqual([
      "item",
      "broken",
      "item",
    ]);
  });

  test("is 404 not-in-trash for a path that isn't the item's or under it", async () => {
    for (const path of ["inbox/budget.txt", "inbox/tripping", "inbox/trip/../budget.txt"]) {
      const response = await get("/raw", { path, entry: trip.id });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: "not-in-trash" } });
    }
  });

  test("never leaves the entry: `..`, another entry's item and a symlink are refused", async () => {
    const other = await moveToTrash(nest.path, "inbox/budget.txt", { authority: "local-api" });
    const escaping = await get("/raw", { path: "inbox/trip/../../budget.txt", entry: trip.id });
    expect(escaping.statusCode).toBe(404);
    const otherEntry = await get("/raw", { path: "inbox/budget.txt", entry: trip.id });
    expect(otherEntry.statusCode).toBe(404);
    expect((await get("/raw", { path: "inbox/budget.txt", entry: other.id })).body).toBe("budget");

    const outside = join(dir, "outside.txt");
    await writeFile(outside, "secret");
    const item = join(nest.path, ".nido/trash", trip.id, "item/trip");
    await symlink(outside, join(item, "link.txt"));
    for (const route of ["/raw", "/items/text", "/html-preview", "/items/audio-details"]) {
      const response = await get(route, { path: "inbox/trip/link.txt", entry: trip.id });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
      expect(response.body).not.toContain("secret");
    }
  });

  test("is 404 for an entry ID that isn't a UUIDv7, or no entry's", async () => {
    for (const entry of ["not-an-id", createId()]) {
      const response = await get("/raw", { path: "inbox/trip/photo.png", entry });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ error: { code: "not-in-trash" } });
    }
  });

  test("a save never writes into the trash: its body doesn't take `entry`", async () => {
    const page = (
      await get("/items/document", { path: "inbox/trip", entry: trip.id })
    ).json<PageDocument>();
    const saved = await app.inject({
      method: "POST",
      url: `/v1/nests/${nest.id}/items/document/edits`,
      payload: {
        path: "inbox/trip",
        id: trip.ids[0]?.id ?? createId(),
        revision: page.revision,
        entry: trip.id,
        edits: [],
      },
    });
    expect(saved.statusCode).not.toBe(200);
    const kept = join(nest.path, ".nido/trash", trip.id, "item/trip/page.md");
    expect(await readFile(kept, "utf8")).toBe(PAGE);
  });
});

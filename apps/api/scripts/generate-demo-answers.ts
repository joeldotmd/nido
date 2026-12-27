/**
 * Writes the Web demo's sample answers: `apps/web/src/demo/demo-answers.json` and the raw files in
 * `apps/web/src/demo/raw/`. It builds the `demo` sample Home in a temporary folder, gives every item
 * an ID there, and records what this API answers. Then it plays a few chats in the same Nest
 * through the Chats routes, with the Chats service and the fake agent, and records their answers
 * and event streams in `apps/web/src/demo/chats-answers.json` (`demo-chats.ts`). `--check` writes
 * into a temporary folder instead and fails when the committed copy differs.
 *
 * IDs and times are the same on every run. In the Nest's answers, the only fields rewritten are
 * `createdAt`, set to `modifiedAt`, as a file's creation time can't be set, and a Nest's
 * `rootPath`, its temporary folder, set to `DEMO_ROOT` with the same folders under it. In the Chats answers,
 * the IDs the service makes at random are numbered by where they first appear (`stable-ids.ts`).
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, sep } from "node:path";
import {
  type AudioDetails,
  buildIdMap,
  ensureItemId,
  ItemIdentityError,
  type ItemListing,
  type ItemSummary,
  type VideoCaptions,
} from "@nido/core";
import { buildSampleHome, sequentialIdFactory, setSampleTimes } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "../src/testing/signed-in-app.js";
import { differences, type Recorded, writeRecorded } from "./demo-answer-files.js";
import { recordDemoChats } from "./demo-chats.js";

const DEMO_FOLDER = join(import.meta.dir, "../../web/src/demo");
/** The names the demo's name filter answers. */
const SEARCH_NAMES = ["notes", "sample", "project", "health", "readme"];
/** Previews that load the file itself. */
const RAW_PREVIEWS = new Set(["image", "svg", "pdf", "audio", "video"]);
const PEEKS = { shown: false, withHidden: true } as const;
/** Where the demo's Home seems to be on disk, the same on every system. */
const DEMO_ROOT = "/home/demo";

/** A cover's file extension, by its media type. */
const COVER_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};

async function answer(app: FastifyInstance, method: "GET" | "POST", url: string, body?: object) {
  const response = await app.inject({ method, url, payload: body });
  if (response.statusCode !== 200) {
    throw new Error(`${method} ${url} answered ${response.statusCode}: ${response.body}`);
  }
  return response;
}

const query = (route: string, params: Record<string, string | boolean>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== false) search.set(key, String(value));
  }
  return `${route}?${search}`;
};

/**
 * Every folder's listing, top first, in listing order. `.nido` is listed but not opened: its
 * catalog files hold inode numbers and times that differ on every run. With `pagesOnly`, the
 * Pages sidebar's listings.
 */
async function walk(
  app: FastifyInstance,
  nestId: string,
  showHidden: boolean,
  pagesOnly = false,
): Promise<Map<string, ItemListing>> {
  const listings = new Map<string, ItemListing>();
  const folders = ["."];
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift()) {
    const url = query(`/v1/nests/${nestId}/items`, { path: folder, showHidden, pagesOnly });
    const listing = (await answer(app, "GET", url)).json<ItemListing>();
    listings.set(folder, listing);
    const opened = listing.items.filter((item) => item.canContain && item.path !== ".nido");
    folders.push(...opened.map((item) => item.path));
  }
  return listings;
}

/**
 * Gives every item an ID in the temporary Home, through Core so the IDs come from `idFactory`. Like
 * the identify route, it passes the Nest's ID owners, so a copy gets an ID of its own.
 */
async function identifyAll(nestPath: string, items: ItemSummary[], idFactory: () => string) {
  const idMap = await buildIdMap(nestPath);
  for (const item of items) {
    try {
      await ensureItemId(nestPath, item.path, { idFactory, idMap });
    } catch (error) {
      if (!(error instanceof ItemIdentityError && error.code === "not-identifiable")) throw error;
    }
  }
}

/** `createdAt` follows `modifiedAt`, wherever an item summary appears. */
function fixCreatedAt(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fixCreatedAt);
  if (typeof value !== "object" || value === null) return value;
  const fixed = Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, fixCreatedAt(inner)]),
  );
  if ("createdAt" in fixed && fixed.createdAt !== null) fixed.createdAt = fixed.modifiedAt;
  return fixed;
}

/** `nest` with its `rootPath` under `DEMO_ROOT` in place of `dir`, written with `/`. */
function demoRootPath(nest: unknown, dir: string): unknown {
  if (typeof nest !== "object" || nest === null || !("rootPath" in nest)) return nest;
  if (typeof nest.rootPath !== "string") return nest;
  const inside = relative(dir, nest.rootPath).split(sep).join("/");
  return { ...nest, rootPath: `${DEMO_ROOT}/${inside}` };
}

async function record(
  app: FastifyInstance,
  nestId: string,
  dir: string,
): Promise<Omit<Recorded, "chats">> {
  const nestUrl = `/v1/nests/${nestId}`;
  const get = async (url: string) => (await answer(app, "GET", url)).json<unknown>();
  const perPeek = async <T>(read: (showHidden: boolean) => Promise<T>) => ({
    shown: await read(PEEKS.shown),
    withHidden: await read(PEEKS.withHidden),
  });

  const listings = await perPeek(async (showHidden) =>
    Object.fromEntries(await walk(app, nestId, showHidden)),
  );
  const pageListings = await perPeek(async (showHidden) =>
    Object.fromEntries(await walk(app, nestId, showHidden, true)),
  );
  const items = Object.values(listings.withHidden).flatMap((listing) => listing.items);

  const byPath: Record<string, unknown> = {};
  const byId: Record<string, unknown> = {};
  const identified: Record<string, unknown> = {};
  const text: Record<string, unknown> = {};
  const documents: Record<string, unknown> = {};
  const captions: Record<string, VideoCaptions> = {};
  const audioDetails: Record<string, AudioDetails> = {};
  const raw: Record<string, string> = {};
  const covers: Record<string, string> = {};
  const rawFiles = new Map<string, Buffer>();
  const recordRaw = async (path: string, name: string) => {
    const response = await answer(app, "GET", query(`${nestUrl}/raw`, { path }));
    if (rawFiles.has(name)) throw new Error(`Two raw answers share the name ${name}.`);
    raw[path] = name;
    rawFiles.set(name, response.rawPayload);
  };
  for (const item of items) {
    byPath[item.path] = await get(query(`${nestUrl}/items/by-path`, { path: item.path }));
    if (item.id) {
      byId[item.id] = await get(`/v1/items/${item.id}`);
      const url = `${nestUrl}/items/identify`;
      identified[item.path] = (await answer(app, "POST", url, { path: item.path })).json();
    }
    if (item.modes.includes("source")) {
      // A Page folder's source is its `page.md`.
      const path =
        item.pageRepresentation === "page-container" ? `${item.path}/page.md` : item.path;
      text[path] = await get(query(`${nestUrl}/items/text`, { path }));
    }
    if (item.pageRepresentation) {
      documents[item.path] = await get(query(`${nestUrl}/items/document`, { path: item.path }));
    }
    if (item.preview && RAW_PREVIEWS.has(item.preview)) await recordRaw(item.path, item.name);
    if (item.preview === "video") {
      const found = (
        await answer(app, "GET", query(`${nestUrl}/items/captions`, { path: item.path }))
      ).json<VideoCaptions>();
      captions[item.path] = found;
      // The video's player loads its captions file too.
      if (found.path) await recordRaw(found.path, basename(found.path));
    }
    if (item.preview === "audio") {
      const details = (
        await answer(app, "GET", query(`${nestUrl}/items/audio-details`, { path: item.path }))
      ).json<AudioDetails>();
      audioDetails[item.path] = details;
      // The player shows its cover too.
      const { cover } = details;
      if (cover) {
        const extension = COVER_EXTENSIONS[cover.mediaType];
        if (!extension) throw new Error(`No file extension for a ${cover.mediaType} cover.`);
        const name = `${item.name}.cover.${extension}`;
        if (rawFiles.has(name)) throw new Error(`Two raw answers share the name ${name}.`);
        const url = query(`${nestUrl}/items/audio-cover`, { path: item.path });
        covers[item.path] = name;
        rawFiles.set(name, (await answer(app, "GET", url)).rawPayload);
      }
    }
  }

  const searchAll = (pagesOnly: boolean) =>
    perPeek(async (showHidden) => {
      const results: Record<string, unknown> = {};
      for (const name of SEARCH_NAMES) {
        const url = query(`${nestUrl}/items/search`, { name, showHidden, pagesOnly });
        results[name] = await get(url);
      }
      return results;
    });
  const search = await searchAll(false);
  const pageSearch = await searchAll(true);
  const listed = await get("/v1/nests");
  if (
    typeof listed !== "object" ||
    listed === null ||
    !("nests" in listed) ||
    !Array.isArray(listed.nests)
  ) {
    throw new Error("The Nests answer has no list of Nests.");
  }
  const answers = {
    nests: { nests: listed.nests.map((nest: unknown) => demoRootPath(nest, dir)) },
    nest: demoRootPath(await get(nestUrl), dir),
    listings,
    pageListings,
    byPath,
    byId,
    identified,
    projects: await perPeek((showHidden) => get(query(`${nestUrl}/projects`, { showHidden }))),
    pages: await perPeek((showHidden) => get(query(`${nestUrl}/pages`, { showHidden }))),
    trash: await get(`${nestUrl}/trash`),
    search,
    pageSearch,
    text,
    documents,
    captions,
    audioDetails,
    raw,
    covers,
  };
  return { answers: fixCreatedAt(answers), raw: rawFiles };
}

async function generate(): Promise<Recorded> {
  const dir = await mkdtemp(join(tmpdir(), "nido-demo-answers-"));
  try {
    const idFactory = sequentialIdFactory();
    const home = await buildSampleHome(dir, { variant: "demo", idFactory });
    const nest = home.nests[0]!;

    const lister = await createSignedInApp({ homePath: home.homePath });
    const all = await walk(lister, nest.id, true).finally(() => lister.close());
    await identifyAll(
      nest.path,
      [...all.values()].flatMap((listing) => listing.items),
      idFactory,
    );
    // IDs written into frontmatter change file times.
    await setSampleTimes(home.homePath);

    const app = await createSignedInApp({ homePath: home.homePath });
    const recorded = await record(app, nest.id, dir).finally(() => app.close());
    if (JSON.stringify(recorded.answers).includes(dir)) {
      throw new Error("An answer names the temporary folder.");
    }
    // After the Nest's answers, as each chat's transcript is a new file in the Nest.
    return { ...recorded, chats: await recordDemoChats(dir, home.homePath, nest) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const recorded = await generate();
if (process.argv.includes("--check")) {
  const folder = await mkdtemp(join(tmpdir(), "nido-demo-answers-check-"));
  try {
    await writeRecorded(folder, recorded);
    const changed = await differences(folder, DEMO_FOLDER);
    if (changed.length > 0) {
      console.error(`The demo answers are out of date: ${changed.join(", ")}.`);
      console.error("Run `bun run demo-answers` and commit the result.");
      process.exitCode = 1;
    } else {
      console.log("The demo answers are up to date.");
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
} else {
  await writeRecorded(DEMO_FOLDER, recorded);
  console.log(`Wrote the demo answers to ${DEMO_FOLDER}.`);
}

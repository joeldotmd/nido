import {
  ContentInspectError,
  ContentReadError,
  FileBytesError,
  findVideoCaptions,
  openFileBytes,
  openFolderArchive,
  readAudioDetails,
  readItemText,
  type AudioDetailsCache,
} from "@nido/core";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { parseByteRange } from "./byte-range.js";
import { asked, MOVE_COUNT_HEADER, PathLog, seenProperty, type SeenQuery } from "./path-log.js";
import { entryProperty, readRootOf, type EntryQuery, type ReadRoot } from "./entry-read.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import {
  readHtmlScripts,
  readWebAudioDetailsLimits,
  readWebTextLimits,
  type HtmlScripts,
} from "./web-settings.js";
import { routeAction } from "./route-actions.js";

type FileRoutesOptions = {
  homePath: string;
  audioDetailsCache: AudioDetailsCache;
  counts?: PathLog;
};

type RawQuery = EntryQuery &
  SeenQuery & {
    path: string;
    /** `1` saves the file instead of showing it. */
    download?: "1";
  };

const rawQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: {
    path: { type: "string", minLength: 1 },
    download: { type: "string", enum: ["1"] },
    ...entryProperty,
    ...seenProperty,
  },
} as const;

/** The archive path and the optional reading that came with it. */
type PathSeenQuery = { path: string } & SeenQuery;

const pathSeenSchema = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: { path: { type: "string", minLength: 1 }, ...seenProperty },
} as const;

/** A path, and the trash entry it's read from, if any. */
type PathEntryQuery = { path: string } & EntryQuery;

const pathEntrySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: { path: { type: "string", minLength: 1 }, ...entryProperty },
} as const;

/** The path, its optional reading, and the trash entry to read from, if any. */
type PathEntrySeenQuery = PathEntryQuery & SeenQuery;

const pathEntrySeenSchema = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: { ...pathEntrySchema.properties, ...seenProperty },
} as const;

/** Close the stream before retrying if a path change finished while the stream was opening. */
function stillOpen(stream: { destroy(): void }, still: () => void): void {
  try {
    still();
  } catch (error) {
    stream.destroy();
    throw error;
  }
}

type TextQuery = EntryQuery & {
  path: string;
  /** Reads text above the warn limit. */
  force?: boolean;
};

const textQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path"],
  properties: {
    path: { type: "string", minLength: 1 },
    force: { type: "boolean" },
    ...entryProperty,
  },
} as const;

const SANDBOX = "sandbox";
// An SVG can't run scripts or load anything, but keeps its inline styles and embedded images.
const SVG_POLICY = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/**
 * The type a file is served as and its `Content-Security-Policy`. HTML is served as text here, so
 * it never runs from this route; Preview mode shows it from the sealed route below. A PDF has no
 * policy: Chromium refuses its viewer in a sandbox.
 */
function servedAs(mediaType: string): { contentType: string; policy: string | null } {
  if (mediaType === "text/html")
    return { contentType: "text/plain; charset=utf-8", policy: SANDBOX };
  if (mediaType === "image/svg+xml") return { contentType: mediaType, policy: SVG_POLICY };
  if (mediaType === "application/pdf") return { contentType: mediaType, policy: null };
  return { contentType: mediaType, policy: SANDBOX };
}

/**
 * The policy an HTML file runs under in Preview mode, following `preview.htmlScripts`. `sandbox`
 * without `allow-same-origin` gives the page an opaque origin, so it can't read Nido's storage or
 * call the API as the user, even when opened on its own. `default-src 'none'` stops every request
 * out, to Nido or the internet: only the file's own inline scripts (when they may run) and styles,
 * and `data:` images, load. `form-action 'none'` refuses form posts. Navigation isn't a CSP
 * matter: the Web app's frame holds that.
 */
export function sealedHtmlPolicy(scripts: HtmlScripts): string {
  return scripts === "run"
    ? "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'"
    : "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'";
}

/** An HTML file's bytes as a sealed page, for Preview mode's frame. Anything else is refused. */
async function sendSealedHtml(
  request: FastifyRequest,
  reply: FastifyReply,
  { root, path }: ReadRoot,
  homePath: string,
  still: () => void,
): Promise<FastifyReply> {
  // Read before opening the file, so a broken settings.json leaves nothing open.
  const scripts = await readHtmlScripts(homePath);
  const file = await openFileBytes(root, path);
  stillOpen(file.stream, still);
  if (file.mediaType !== "text/html") {
    file.stream.destroy();
    throw new ContentReadError(`Content path is not an HTML file: "${path}"`, "it isn't HTML");
  }
  reply.headers({
    // No charset: the file's own `<meta charset>` decides, as when a browser opens it.
    "content-type": "text/html",
    "content-security-policy": sealedHtmlPolicy(scripts),
    "content-length": file.size,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "same-origin",
    // The policy follows a setting, so a kept copy could run under the old one.
    "cache-control": "no-store",
  });
  if (request.method === "HEAD") file.stream.destroy();
  return reply.send(file.stream);
}

/** An audio file's cover image, with the type its bytes show. A file without one is not found. */
async function sendAudioCover(
  reply: FastifyReply,
  { root, path }: ReadRoot,
  options: FileRoutesOptions,
  still: () => void,
): Promise<FastifyReply> {
  const limits = await readWebAudioDetailsLimits(options.homePath);
  const { cover, revision } = await readAudioDetails(root, path, limits, {
    cache: options.audioDetailsCache,
  });
  still();
  if (!cover) {
    throw new ContentInspectError("not-found", `Audio file has no cover art: "${path}"`);
  }
  reply.headers({
    "content-type": cover.mediaType,
    "content-length": cover.data.length,
    "x-content-type-options": "nosniff",
    "content-security-policy": SANDBOX,
    "cross-origin-resource-policy": "same-origin",
    "cache-control": "no-cache",
    // The cover limit decides whether there is a cover, so it's part of the tag.
    etag: `"${revision}:${limits.coverBytes}"`,
  });
  return reply.send(Buffer.from(cover.data.buffer, cover.data.byteOffset, cover.data.length));
}

/** RFC 5987 encoding, which also escapes the `'()*` that `encodeURIComponent` leaves. */
function encodeFileName(name: string): string {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** A folder as a zip download, streamed as it's read. */
async function sendFolderArchive(
  request: FastifyRequest,
  reply: FastifyReply,
  nestRoot: string,
  path: string,
  still: () => void,
): Promise<FastifyReply> {
  const archive = await openFolderArchive(nestRoot, path);
  stillOpen(archive.stream, still);
  reply.headers({
    "content-type": "application/zip",
    "content-disposition": `attachment; filename*=UTF-8''${encodeFileName(archive.name)}`,
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    // Built from the folder as it is now, so never kept.
    "cache-control": "no-store",
  });
  if (request.method === "HEAD") archive.stream.destroy();
  return reply.send(archive.stream);
}

async function sendFileBytes(
  request: FastifyRequest<{ Querystring: RawQuery }>,
  reply: FastifyReply,
  { root, path }: ReadRoot,
  still: () => void,
): Promise<FastifyReply> {
  const { query } = request;
  reply.headers({
    "accept-ranges": "bytes",
    "x-content-type-options": "nosniff",
    "cache-control": "no-cache",
    // Keeps another site's `<script>` or `<img>` from loading a Nest's files.
    "cross-origin-resource-policy": "same-origin",
  });
  const range = parseByteRange(request.headers.range);
  try {
    const file = await openFileBytes(
      root,
      path,
      range !== null && range !== "invalid" ? { range } : {},
    );
    stillOpen(file.stream, still);
    if (range === "invalid") {
      file.stream.destroy();
      throw new FileBytesError("invalid-range", "Unable to read the Range header.", file.size);
    }
    const { contentType, policy } = servedAs(file.mediaType);
    reply.headers({
      "content-type": contentType,
      etag: file.etag,
      "last-modified": new Date(file.modifiedAt).toUTCString(),
    });
    if (policy) reply.header("content-security-policy", policy);
    if (query.download) {
      reply.header(
        "content-disposition",
        `attachment; filename*=UTF-8''${encodeFileName(file.name)}`,
      );
    }
    if (file.range) {
      const { start, end } = file.range;
      reply.code(206).headers({
        "content-range": `bytes ${start}-${end}/${file.size}`,
        "content-length": end - start + 1,
      });
    } else {
      reply.header("content-length", file.size);
    }
    // Fastify's HEAD route would read the stream to its end; closed, the file isn't read.
    if (request.method === "HEAD") file.stream.destroy();
    return reply.send(file.stream);
  } catch (error) {
    if (error instanceof FileBytesError) reply.header("content-range", `bytes */${error.size}`);
    throw error;
  }
}

/**
 * `GET /v1/nests/:nestId/raw?path=&download=`, a file's bytes with `Range` support;
 * `GET /v1/nests/:nestId/archive?path=`, a folder as a zip download;
 * `GET /v1/nests/:nestId/html-preview?path=`, an HTML file as a sealed page for Preview mode;
 * `GET /v1/nests/:nestId/items/text?path=&force=`, a file's text for the Source mode within the
 * `web` client's size limits;
 * `GET /v1/nests/:nestId/items/audio-details?path=`, an audio file's title, artist, album, duration
 * and cover type and size, within the `web` client's audio details limits;
 * `GET /v1/nests/:nestId/items/audio-cover?path=`, its cover image; and
 * `GET /v1/nests/:nestId/items/captions?path=`, a video's captions file, or null.
 *
 * All but `/archive` take `entry`, a trash entry's ID, to read a trashed item from the trash, with
 * `path` where it was (`entry-read.ts`).
 */
export async function registerFileRoutes(
  app: FastifyInstance,
  options: FileRoutesOptions,
): Promise<void> {
  const { homePath, counts = new PathLog() } = options;

  app.get<{ Params: NestParams; Querystring: RawQuery }>(
    "/v1/nests/:nestId/raw",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: rawQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) =>
        counts.openAt(nest.id, asked(request.query), async ({ path, label, still }) => {
          reply.header(MOVE_COUNT_HEADER, label);
          const read = await readRootOf(nest.rootPath, path, request.query.entry);
          return sendFileBytes(request, reply, read, still);
        }),
      ),
  );

  app.get<{ Params: NestParams; Querystring: PathSeenQuery }>(
    "/v1/nests/:nestId/archive",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: pathSeenSchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, (nest) =>
        counts.openAt(nest.id, request.query, async ({ path, label, still }) => {
          reply.header(MOVE_COUNT_HEADER, label);
          return sendFolderArchive(request, reply, nest.rootPath, path, still);
        }),
      ),
  );

  app.get<{ Params: NestParams; Querystring: PathEntrySeenQuery }>(
    "/v1/nests/:nestId/html-preview",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: pathEntrySeenSchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) =>
        counts.openAt(nest.id, asked(request.query), async ({ path, label, still }) => {
          reply.header(MOVE_COUNT_HEADER, label);
          const read = await readRootOf(nest.rootPath, path, request.query.entry);
          return sendSealedHtml(request, reply, read, homePath, still);
        }),
      ),
  );

  app.get<{ Params: NestParams; Querystring: TextQuery }>(
    "/v1/nests/:nestId/items/text",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: textQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { path, entry, force = false } = request.query;
        const read = await readRootOf(nest.rootPath, path, entry);
        return readItemText(read.root, read.path, {
          force,
          limits: await readWebTextLimits(homePath),
        });
      }),
  );

  app.get<{ Params: NestParams; Querystring: PathEntryQuery }>(
    "/v1/nests/:nestId/items/audio-details",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: pathEntrySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { root, path } = await readRootOf(
          nest.rootPath,
          request.query.path,
          request.query.entry,
        );
        const limits = await readWebAudioDetailsLimits(homePath);
        const read = await readAudioDetails(root, path, limits, {
          cache: options.audioDetailsCache,
        });
        return read.details;
      }),
  );

  app.get<{ Params: NestParams; Querystring: PathEntrySeenQuery }>(
    "/v1/nests/:nestId/items/audio-cover",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: pathEntrySeenSchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) =>
        counts.openAt(nest.id, asked(request.query), async ({ path, label, still }) => {
          reply.header(MOVE_COUNT_HEADER, label);
          const read = await readRootOf(nest.rootPath, path, request.query.entry);
          return sendAudioCover(reply, read, options, still);
        }),
      ),
  );

  app.get<{ Params: NestParams; Querystring: PathEntryQuery }>(
    "/v1/nests/:nestId/items/captions",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: pathEntrySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const read = await readRootOf(nest.rootPath, request.query.path, request.query.entry);
        const captions = await findVideoCaptions(read.root, read.path);
        return { path: captions.path === null ? null : read.place(captions.path) };
      }),
  );
}

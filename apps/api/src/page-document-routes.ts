import {
  mdastParser,
  readPageDocument,
  readPageDocumentUnless,
  readPageLinks,
  resolveLink,
  trashedPageRead,
  type IdMap,
  type ReadPageDocumentOptions,
  type RegisteredNest,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { entryProperty, type EntryQuery } from "./entry-read.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import {
  nestParamsSchema,
  pathSchema,
  withRegisteredNest,
  type NestParams,
  type PathQuery,
} from "./registered-nest.js";
import { routeAction } from "./route-actions.js";

type DocumentQuery = PathQuery & EntryQuery & { unlessRevision?: string };

const documentQuerySchema = {
  ...pathSchema,
  properties: {
    ...pathSchema.properties,
    unlessRevision: { type: "string", minLength: 1 },
    ...entryProperty,
  },
} as const;

const linksQuerySchema = {
  ...pathSchema,
  properties: { ...pathSchema.properties, ...entryProperty },
} as const;

type PageDocumentRoutesOptions = {
  homePath: string;
  idMaps: KeptIdMaps;
};

/** What a Page is read with: its root and path, and how its links resolve. */
type PageRead = { root: string; path: string; options: ReadPageDocumentOptions };

/**
 * How to read the Page at `path` in `nest`, or with `entry` the trashed Page, whose links resolve
 * as if it were still at `path`. The ID map loads on the first link, so Pages without links skip
 * the records walk.
 */
async function pageRead(
  nest: RegisteredNest,
  idMaps: KeptIdMaps,
  { path, entry }: PathQuery & EntryQuery,
): Promise<PageRead> {
  let kept: Promise<IdMap> | undefined;
  const idMap = () => (kept ??= idMaps.get(nest));
  if (entry !== undefined) {
    return trashedPageRead(nest.rootPath, entry, path, {
      parser: mdastParser,
      nestId: nest.id,
      idMap,
    });
  }
  return {
    root: nest.rootPath,
    path,
    options: {
      parser: mdastParser,
      resolveLink: async (pagePath, link) =>
        resolveLink(nest.rootPath, pagePath, link, { nestId: nest.id, idMap: await idMap() }),
    },
  };
}

/**
 * `GET /v1/nests/:nestId/items/document?path=`, a Page, Page folder or Markdown file as blocks with
 * their source ranges, its links resolved within the Nest, and the file's text. With
 * `&unlessRevision=`, a file that still has that revision answers only `{ unchanged: true }` and
 * its revision.
 *
 * `GET /v1/nests/:nestId/items/document/links?path=`, where each of that document's links goes
 * now, at the ranges the document gives them, without the rest of the document.
 *
 * Both take `entry`, a trash entry's ID, to read a trashed Page from the trash, with `path` where
 * it was: its links resolve from there, and its document is never writable.
 */
export async function registerPageDocumentRoutes(
  app: FastifyInstance,
  options: PageDocumentRoutesOptions,
): Promise<void> {
  app.get<{ Params: NestParams; Querystring: DocumentQuery }>(
    "/v1/nests/:nestId/items/document",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: documentQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const { root, path, options: read } = await pageRead(nest, options.idMaps, request.query);
        const { unlessRevision } = request.query;
        const document =
          unlessRevision === undefined
            ? await readPageDocument(root, path, read)
            : await readPageDocumentUnless(root, path, unlessRevision, read);
        // A Page in the trash is never written.
        return request.query.entry !== undefined && "writable" in document
          ? { ...document, writable: false }
          : document;
      }),
  );

  app.get<{ Params: NestParams; Querystring: PathQuery & EntryQuery }>(
    "/v1/nests/:nestId/items/document/links",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: linksQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const { root, path, options: read } = await pageRead(nest, options.idMaps, request.query);
        return readPageLinks(root, path, read);
      }),
  );
}

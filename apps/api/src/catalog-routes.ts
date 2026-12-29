import {
  findItemsByName,
  ITEM_TYPES,
  itemTypeNamed,
  listPagesByFolder,
  listProjects,
  nestDisplayName,
  type ItemType,
  type PageHeadCache,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import type { KeptCatalogs } from "./kept-catalogs.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readWebListSettings, showHiddenProperty, type ShowHiddenQuery } from "./web-settings.js";
import { sendLabelled, type PathLog } from "./path-log.js";
import { routeAction } from "./route-actions.js";

type CatalogRoutesOptions = {
  homePath: string;
  headCache: PageHeadCache;
  catalogs: KeptCatalogs;
  counts: PathLog;
};

/**
 * `pagesOnly`: only the Nido pages (pages in folder form, and the Markdown files in a Collection's
 * folder, its items) and the folders with one somewhere below, as Core's `pageFolders()` decides.
 */
export const pagesOnlyProperty = { pagesOnly: { type: "boolean" } } as const;

export type PagesOnlyQuery = { pagesOnly?: boolean };

type ListQuery = ShowHiddenQuery & PagesOnlyQuery;

type SearchQuery = ListQuery & {
  name: string;
  /** Comma-separated item types, as `nido search --type` takes them: only items of these. */
  type?: string;
  /** Return only folders and pages stored as folders. */
  canContain?: boolean;
  /** Leave out the item at this path and everything in it. */
  outside?: string;
};

// The words `--type` takes, `directory` among them, comma-separated.
const TYPE_WORD = `(?:${[...ITEM_TYPES, "directory"].join("|")})`;

const showHiddenQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: showHiddenProperty,
} as const;

const pagesQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: { ...showHiddenProperty, ...pagesOnlyProperty },
} as const;

const searchQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["name"],
  properties: {
    // A name of only spaces counts as empty.
    name: { type: "string", pattern: "\\S" },
    type: { type: "string", pattern: `^${TYPE_WORD}(,${TYPE_WORD})*$` },
    ...showHiddenProperty,
    ...pagesOnlyProperty,
    canContain: { type: "boolean" },
    outside: { type: "string", minLength: 1 },
  },
} as const;

/** The types a search's `type` names; none when it names none. */
function searchTypes(type: string | undefined): ItemType[] {
  if (type === undefined) return [];
  return [...new Set(type.split(",").flatMap((word) => itemTypeNamed(word) ?? []))];
}

/**
 * The Nest-wide lists the Web sidebar shows, from a walk of the Nest (never the catalog index) with
 * the Web app's hidden-file rules:
 * `GET /v1/nests/:nestId/projects`, `GET /v1/nests/:nestId/pages` and
 * `GET /v1/nests/:nestId/items/search?name=`. Search accepts one type or a comma-separated list, as
 * in `nido search --type`. The `canContain` filter excludes files and single-file pages. The
 * `outside` filter excludes the item at the given path and everything inside it. All three filters
 * apply before the result limit. On the pages and search routes, `pagesOnly` restricts results to
 * pages in the saved catalog. Search also includes their ancestor folders.
 */
export async function registerCatalogRoutes(
  app: FastifyInstance,
  options: CatalogRoutesOptions,
): Promise<void> {
  const { homePath, headCache, catalogs, counts } = options;

  app.get<{ Params: NestParams; Querystring: ShowHiddenQuery }>(
    "/v1/nests/:nestId/projects",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: showHiddenQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) =>
        sendLabelled(reply, counts, nest.id, async () => {
          const { hidden } = await readWebListSettings(homePath, request.query.showHidden ?? false);
          return listProjects(nest.rootPath, {
            hidden,
            headCache,
            catalog: await catalogs.get(nest),
          });
        }),
      ),
  );

  app.get<{ Params: NestParams; Querystring: ListQuery }>(
    "/v1/nests/:nestId/pages",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: pagesQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) =>
        sendLabelled(reply, counts, nest.id, async () => {
          const [settings, nestName] = await Promise.all([
            readWebListSettings(homePath, request.query.showHidden ?? false),
            nestDisplayName(nest),
          ]);
          const catalog = await catalogs.get(nest);
          const groups = await listPagesByFolder(nest.rootPath, {
            hidden: settings.hidden,
            sortOrder: settings.pagesSortOrder,
            nestName,
            headCache,
            catalog,
            pagesOnly: request.query.pagesOnly
              ? await catalogs.pageFolders(nest, catalog)
              : undefined,
          });
          return { groups };
        }),
      ),
  );

  app.get<{ Params: NestParams; Querystring: SearchQuery }>(
    "/v1/nests/:nestId/items/search",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: searchQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) =>
        sendLabelled(reply, counts, nest.id, async () => {
          const settings = await readWebListSettings(homePath, request.query.showHidden ?? false);
          const catalog = await catalogs.get(nest);
          return findItemsByName(nest.rootPath, request.query.name, {
            hidden: settings.hidden,
            sortOrder: settings.explorerSortOrder,
            types: searchTypes(request.query.type),
            canContain: request.query.canContain,
            outside: request.query.outside,
            headCache,
            catalog,
            pagesOnly: request.query.pagesOnly
              ? await catalogs.pageFolders(nest, catalog)
              : undefined,
          });
        }),
      ),
  );
}

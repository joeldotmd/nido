import { listItems, listTrashedItems, type PageHeadCache } from "@nido/core";
import type { FastifyInstance } from "fastify";
import { pagesOnlyProperty, type PagesOnlyQuery } from "./catalog-routes.js";
import { entryProperty, type EntryQuery } from "./entry-read.js";
import type { KeptCatalogs } from "./kept-catalogs.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readWebListSettings, showHiddenProperty, type ShowHiddenQuery } from "./web-settings.js";
import { sendLabelled, type PathLog } from "./path-log.js";
import { routeAction } from "./route-actions.js";

type ItemRoutesOptions = {
  homePath: string;
  headCache: PageHeadCache;
  idMaps: KeptIdMaps;
  catalogs: KeptCatalogs;
  counts: PathLog;
};

/** Here the peek also browses inside `.nido` and `.git`. */
type ItemsQuery = ShowHiddenQuery &
  EntryQuery &
  PagesOnlyQuery & {
    path?: string;
  };

const itemsQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    path: { type: "string", minLength: 1 },
    ...showHiddenProperty,
    ...entryProperty,
    ...pagesOnlyProperty,
  },
  // The trash keeps no catalog, so a trashed folder can't be listed Pages only.
  not: { required: ["entry", "pagesOnly"] },
} as const;

/**
 * `GET /v1/nests/:nestId/items`: one folder's items, with the Web app's hidden-file rules and sort
 * order from settings. With `entry`, a trashed folder's items, from the trash: `path` is where the
 * folder was, and Git-ignored items are listed as any others are. With `pagesOnly`, only the Nido
 * Pages and the folders with one below, from the kept catalog's set; not with `entry`.
 */
export async function registerItemRoutes(
  app: FastifyInstance,
  options: ItemRoutesOptions,
): Promise<void> {
  app.get<{ Params: NestParams; Querystring: ItemsQuery }>(
    "/v1/nests/:nestId/items",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: itemsQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) =>
        sendLabelled(reply, options.counts, nest.id, async () => {
          const showHidden = request.query.showHidden ?? false;
          const settings = await readWebListSettings(options.homePath, showHidden);
          const { entry } = request.query;
          if (entry !== undefined) {
            return listTrashedItems(nest.rootPath, entry, request.query.path ?? ".", {
              hidden: settings.hidden,
              sortOrder: settings.explorerSortOrder,
            });
          }
          const pagesOnly = request.query.pagesOnly
            ? await options.catalogs.pageFolders(nest, await options.catalogs.get(nest))
            : undefined;
          return listItems(nest.rootPath, request.query.path ?? ".", {
            hidden: settings.hidden,
            sortOrder: settings.explorerSortOrder,
            includeSystem: showHidden,
            includeRepositoryInternal: showHidden,
            idMap: await options.idMaps.get(nest),
            headCache: options.headCache,
            pagesOnly,
          });
        }),
      ),
  );
}

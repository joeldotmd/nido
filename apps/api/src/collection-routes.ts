import { runCollectionView } from "@nido/core";
import type { FastifyInstance } from "fastify";
import { collectionAnswer } from "./collection-answer.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { sendLabelled, type PathLog } from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readWebListSettings, showHiddenProperty, type ShowHiddenQuery } from "./web-settings.js";
import { routeAction } from "./route-actions.js";

type CollectionQuery = ShowHiddenQuery & {
  path: string;
  view?: string;
  today: string;
  first?: string;
  last?: string;
};

const collectionQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "today"],
  dependencies: { first: ["last"], last: ["first"] },
  properties: {
    path: { type: "string", minLength: 1 },
    view: { type: "string", minLength: 1 },
    today: { type: "string" },
    first: { type: "string" },
    last: { type: "string" },
    ...showHiddenProperty,
  },
};

type CollectionRoutesOptions = {
  homePath: string;
  idMaps: KeptIdMaps;
  counts: PathLog;
};

/**
 * `GET /v1/nests/:nestId/items/collection?path=&today=`, the Collection at `path`, a page folder,
 * with its first view run over its items; `&view=` runs another of its views by name. A page with
 * pages inside that isn't a Collection yet runs with one table view. `today` is the reader's own
 * day, as `2027-01-14`, for dates relative to today: the server's clock can be in another time
 * zone. Pass `first` and `last` together in YYYY-MM-DD format. Calendars and timelines return items
 * that overlap this range, including both endpoints, plus items without dates. The view's items are
 * the ones the Web app's hidden-file settings show; `&showHidden=true` adds the hidden ones. Each
 * of the Collection's definitions comes once, in `collection.fields`; an item's fields name theirs.
 * The view is run at each read; a change to an item reaches the reader as any change does. The
 * `nido-move-count` header tells the client which title moves the paths in this Collection already
 * reflect.
 */
export async function registerCollectionRoutes(
  app: FastifyInstance,
  options: CollectionRoutesOptions,
): Promise<void> {
  app.get<{ Params: NestParams; Querystring: CollectionQuery }>(
    "/v1/nests/:nestId/items/collection",
    {
      ...routeAction("content.read"),
      schema: { params: nestParamsSchema, querystring: collectionQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) =>
        sendLabelled(reply, options.counts, nest.id, async () => {
          const { path, view, today, first, last, showHidden = false } = request.query;
          const days = first === undefined || last === undefined ? undefined : { first, last };
          const { hidden } = await readWebListSettings(options.homePath, showHidden);
          // With the Nest's ID map, a copied item comes without the ID it doesn't own.
          const idMap = await options.idMaps.get(nest);
          return collectionAnswer(
            await runCollectionView(nest.rootPath, path, { view, today, days, hidden, idMap }),
          );
        }),
      ),
  );
}

import { posix } from "node:path";
import {
  buildIdMap,
  ContentInspectError,
  createTrashedIdIndex,
  ensureItemId,
  findItemById,
  findItemByPath,
  findTrashedAtPath,
  findTrashedItemByPath,
  findTrashedForId,
  loadRegisteredNests,
  type ApiErrorBody,
  type IdMap,
  type ItemDetails,
  type ItemsById,
  type ItemLastSeen,
  type MissingItem,
  type PageHeadCache,
  type RegisteredNest,
} from "@nido/core";
import { expandId, MAX_IDS_PER_LOOKUP } from "@nido/core/addresses";
import type { FastifyInstance } from "fastify";
import { entryProperty, type EntryQuery } from "./entry-read.js";
import { errorReply } from "./error-reply.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { createLookupRefresh, type LookupRefresh } from "./lookup-refresh.js";
import { NestQueue } from "./nest-queue.js";
import {
  nestParamsSchema,
  pathSchema,
  withRegisteredNest,
  type NestParams,
  type PathQuery,
} from "./registered-nest.js";

type ItemLookupRoutesOptions = {
  homePath: string;
  headCache: PageHeadCache;
  idMaps: KeptIdMaps;
  /** Refreshes a Nest's catalog when a lookup misses an item its record says is there. */
  refresh?: LookupRefresh;
  /** Assigning an ID can write to the item's file, so it must wait for moves. */
  moves?: NestQueue;
};

type IdParams = {
  id: string;
};

type IdsQuery = {
  ids: string;
};

// Comma-separated IDs, each a UUID or the short form Nido's links show, at most
// `MAX_IDS_PER_LOOKUP`, so a request's work stays bounded.
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const ID_PATTERN = `(?:${UUID}|[0-9a-fA-F]{32})`;
const idsQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["ids"],
  properties: {
    ids: {
      type: "string",
      pattern: `^${ID_PATTERN}(,${ID_PATTERN}){0,${MAX_IDS_PER_LOOKUP - 1}}$`,
    },
  },
} as const;

const byPathQuerySchema = {
  ...pathSchema,
  properties: { ...pathSchema.properties, ...entryProperty },
} as const;

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", minLength: 1 } },
} as const;

/**
 * `GET /v1/nests/:nestId/items/by-path?path=`, `POST /v1/nests/:nestId/items/identify`,
 * `GET /v1/items/:id` and `GET /v1/items?ids=`. Addresses carry only IDs, so the Web app finds an
 * item by path once, gives it an ID if it has none, and opens it by ID from then on. `?ids=` finds
 * up to `MAX_IDS_PER_LOOKUP` items in one request, such as the folders listed by the Settings
 * window's Reset selections.
 *
 * `by-path` takes `entry`, a trash entry's ID, to find a trashed item, or something in it, at
 * `path` where it was. An item that's gone answers 404, `item-not-found` by ID and `not-found` by path, with `trash`
 * when the trash holds it, or `insideTrashed` when it was inside a folder the trash holds.
 */
export async function registerItemLookupRoutes(
  app: FastifyInstance,
  options: ItemLookupRoutesOptions,
): Promise<void> {
  const {
    homePath,
    headCache,
    idMaps,
    refresh = createLookupRefresh(),
    moves = new NestQueue(),
  } = options;
  // Lookups in progress by ID: a request for an ID already being looked up shares its answer.
  const finding = new Map<string, Promise<ItemDetails | MissingItem>>();
  // Each Nest's trashed IDs, read again only once its trash changes: every missing item open in a
  // window asks again after each change to a trash.
  const trashedIds = createTrashedIdIndex();

  async function find(id: string): Promise<ItemDetails | MissingItem> {
    const lookup = await idMaps.lookup(await loadRegisteredNests(homePath));
    const found = await findItemById(homePath, id, {
      idMaps: lookup.idMaps,
      freshIdMap: lookup.freshIdMap,
      headCache,
      refresh,
    });
    lookup.keep();
    return found;
  }

  function findShared(id: string): Promise<ItemDetails | MissingItem> {
    const pending = finding.get(id);
    if (pending) return pending;
    const started = find(id);
    finding.set(id, started);
    const done = () => {
      if (finding.get(id) === started) finding.delete(id);
    };
    started.then(done, done);
    return started;
  }

  app.get<{ Params: NestParams; Querystring: PathQuery & EntryQuery }>(
    "/v1/nests/:nestId/items/by-path",
    { schema: { params: nestParamsSchema, querystring: byPathQuerySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { path, entry } = request.query;
        if (entry !== undefined) return findTrashedItemByPath(nest.rootPath, entry, path);
        try {
          return await findItemByPath(nest.rootPath, path, {
            idMap: await idMaps.get(nest),
            headCache,
          });
        } catch (error) {
          if (!(error instanceof ContentInspectError && error.code === "not-found")) throw error;
          // Nothing is there: say when the trash holds it, or a folder it was in.
          const trashed = await findTrashedAtPath(nest.rootPath, posix.normalize(path));
          if (!trashed) throw error;
          const { status, body } = errorReply(error);
          return reply.code(status).send({ error: { ...body.error, ...trashed } });
        }
      }),
  );

  // A `POST` because it can write the ID into the item's frontmatter or a record.
  app.post<{ Params: NestParams; Body: PathQuery }>(
    "/v1/nests/:nestId/items/identify",
    { schema: { params: nestParamsSchema, body: pathSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const idMap = await idMaps.get(nest);
        const ensured = await moves.share(nest.id, () =>
          ensureItemId(nest.rootPath, request.body.path, { idMap }),
        );
        // The kept map lacks the new ID until the watcher reports the write.
        if (ensured.created) idMaps.forget(nest.id);
        return ensured;
      }),
  );

  app.get<{ Querystring: IdsQuery }>(
    "/v1/items",
    { schema: { querystring: idsQuerySchema } },
    async (request): Promise<ItemsById> => {
      const asked = [...new Set(request.query.ids.split(","))];
      // The ID maps hold the lowercase UUIDs Nido writes and match them exactly.
      const uuid = (id: string) => expandId(id) ?? id.toLowerCase();
      const ids = [...new Set(asked.map(uuid))];
      const nests = await loadRegisteredNests(homePath);
      const lookup = await idMaps.lookup(nests);
      // The lookups run at once, so each Nest's map is built here first, not by each of them.
      await Promise.all(
        nests.map(async (nest) => {
          if (!lookup.idMaps.has(nest.id)) {
            lookup.idMaps.set(nest.id, await buildIdMap(nest.rootPath));
          }
        }),
      );
      // A missing ID rebuilds each Nest's map from its files; once per Nest is enough for them all.
      const fresh = new Map<string, Promise<IdMap>>();
      const freshIdMap = (nest: RegisteredNest) => {
        const built = fresh.get(nest.id) ?? lookup.freshIdMap(nest);
        fresh.set(nest.id, built);
        return built;
      };
      const found = await Promise.all(
        ids.map((id) =>
          findItemById(homePath, id, { idMaps: lookup.idMaps, freshIdMap, headCache, refresh }),
        ),
      );
      const foundById = new Map(ids.map((id, index) => [id, found[index]!]));
      // Each answer under the ID as the caller wrote it, in the order asked.
      const items: ItemsById["items"] = {};
      for (const id of asked) {
        const item = foundById.get(uuid(id))!;
        items[id] = "missing" in item ? null : item;
      }
      lookup.keep();
      return { items };
    },
  );

  app.get<{ Params: IdParams }>(
    "/v1/items/:id",
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const found = await findShared(request.params.id);
      if (!("missing" in found)) return found;
      // Where it was last seen, so the Web app can offer its nearest folder.
      const lastSeen: ItemLastSeen | null =
        found.nestId === null
          ? null
          : {
              nestId: found.nestId,
              lastKnownPath: found.lastKnownPath,
              nearestExistingParent: found.nearestExistingParent,
            };
      // In the trash, or inside a folder that is: where it is, for the trashed view.
      const trashed = await findTrashedForId(homePath, request.params.id, {
        nestId: found.nestId,
        index: trashedIds,
      });
      const body: ApiErrorBody = {
        error: {
          code: "item-not-found",
          ...lastSeen,
          ...(trashed && { nestId: lastSeen?.nestId ?? trashed.nestId }),
          ...(trashed &&
            ("trash" in trashed
              ? { trash: trashed.trash }
              : { insideTrashed: trashed.insideTrashed })),
        },
      };
      return reply.code(404).send(body);
    },
  );
}

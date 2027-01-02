import { posix } from "node:path";
import {
  buildIdMap,
  ContentInspectError,
  createLastItemIndex,
  createTrashedIdIndex,
  ensureItemId,
  findItemById,
  findItemByPath,
  findTrashedAtPath,
  findTrashedItemByPath,
  findTrashedForId,
  isOldIdRecordsError,
  loadRegisteredNests,
  readItemFacts,
  type ApiErrorBody,
  type IdMap,
  type ItemDetails,
  type ItemFactsByPath,
  type ItemIdentityError,
  type ItemsById,
  type ItemLastSeen,
  type MissingItem,
  type PageHeadCache,
  type RegisteredNest,
} from "@nido/core";
import { expandId, MAX_IDS_PER_LOOKUP, MAX_PATHS_PER_LOOKUP } from "@nido/core/addresses";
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
import {
  MOVE_COUNT_HEADER,
  PathLog,
  PathLogError,
  READ_TRIES,
  seenProperty,
  sendFollowed,
  type SeenQuery,
} from "./path-log.js";
import { readWebListSettings } from "./web-settings.js";

type ItemLookupRoutesOptions = {
  homePath: string;
  headCache: PageHeadCache;
  idMaps: KeptIdMaps;
  /** Refreshes a Nest's catalog when a lookup misses an item its record says is there. */
  refresh?: LookupRefresh;
  /** Assigning an ID can write to the item's file, so it must wait for moves. */
  moves?: NestQueue;
  /** Supplies the move count for item lookups. */
  counts?: PathLog;
  /** Returns the current change counter across all Nests (`NestChangeHub.position`). */
  position?: () => number;
};

/**
 * Return the error for this ID when old records prevent a lookup. The batch can then return the
 * other items.
 */
type Found = ItemDetails | MissingItem | ItemIdentityError;

/** An ID lookup returns the item and its Nest’s reading. A missing item has no reading. */
type Counted = { value: Found; label: string | null };

const isItem = (found: Found): found is ItemDetails => "summary" in found;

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
  properties: { ...pathSchema.properties, ...entryProperty, ...seenProperty },
} as const;

const identifyBodySchema = {
  ...pathSchema,
  properties: { ...pathSchema.properties, ...seenProperty },
} as const;

type FactsBody = { paths: string[] };

const factsBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["paths"],
  properties: {
    paths: {
      type: "array",
      minItems: 1,
      maxItems: MAX_PATHS_PER_LOOKUP,
      items: pathSchema.properties.path,
    },
  },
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
 *
 * `POST /v1/nests/:nestId/items/facts` reads what cards and tooltips show for up to
 * `MAX_PATHS_PER_LOOKUP` paths, and answers 200 with a gone item marked `missing`.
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
    counts = new PathLog(),
    position = () => 0,
  } = options;
  // Lookups in progress by ID: a request for an ID already being looked up shares its answer.
  // Share the reading with the result so a later request can't pair an old path with a newer count.
  // The first lookup may have missed the change that triggered the retry. If the retry gets the
  // same answer, the app may never ask again.
  const finding = new Map<string, { at: number; answer: Promise<Counted> }>();
  // Each Nest's trashed IDs, read again only once its trash changes: every missing item open in a
  // window asks again after each change to a trash.
  const trashedIds = createTrashedIdIndex();
  // The item last at each path, for cards of gone items, which also ask again after each change.
  const lastItems = createLastItemIndex();

  /** Each ID looked up in every Nest at once, with ID maps of its own. */
  async function lookUp(ids: readonly string[]): Promise<Found[]> {
    const nests = await loadRegisteredNests(homePath);
    const lookup = await idMaps.lookup(nests);
    // The lookups run at once, so each Nest's map is built here first, not by each of them.
    if (ids.length > 1) {
      await Promise.all(
        nests.map(async (nest) => {
          if (!lookup.idMaps.has(nest.id)) {
            try {
              lookup.idMaps.set(nest.id, await buildIdMap(nest.rootPath));
            } catch (error) {
              // Leave this Nest out of the batch’s ID maps so `findItemById` can keep searching the
              // others.
              if (!isOldIdRecordsError(error)) throw error;
            }
          }
        }),
      );
    }
    // A missing ID rebuilds each Nest's map from its files; once per Nest is enough for them all.
    const fresh = new Map<string, Promise<IdMap>>();
    const freshIdMap = (nest: RegisteredNest) => {
      const built = fresh.get(nest.id) ?? lookup.freshIdMap(nest);
      fresh.set(nest.id, built);
      return built;
    };
    const found = await Promise.all(
      ids.map((id) =>
        findItemById(homePath, id, {
          idMaps: lookup.idMaps,
          freshIdMap,
          headCache,
          refresh,
        }).catch((error: unknown) => {
          if (isOldIdRecordsError(error)) return error;
          throw error;
        }),
      ),
    );
    lookup.keep();
    return found;
  }

  /**
   * Look up all IDs together outside the queue. Group retries by Nest so a lookup never holds one
   * Nest’s queue while waiting for another. Retry missing IDs only if a change finished in at least
   * one Nest during the lookup.
   */
  async function findCounted(ids: readonly string[]): Promise<Map<string, Counted>> {
    const answers = new Map<string, Counted>();
    let left = [...ids];
    for (let tries = 0; left.length > 0; tries += 1) {
      // Stop retrying if the item keeps moving between Nests.
      if (tries === READ_TRIES)
        throw new PathLogError(
          "reading-stale",
          "This item moved between Nests while it was loading. Try again.",
        );
      const last = tries === READ_TRIES - 1;
      const mark = counts.mark();
      const found = await lookUp(left);
      const again = new Map<string, string[]>();
      const asked = left;
      left = [];
      asked.forEach((id, index) => {
        const item = found[index]!;
        if (!isItem(item)) {
          if (last || mark.still()) answers.set(id, { value: item, label: null });
          else left.push(id);
        } else if (mark.still(item.nestId)) {
          answers.set(id, { value: item, label: mark.label(item.nestId) });
        } else {
          again.set(item.nestId, [...(again.get(item.nestId) ?? []), id]);
        }
      });
      for (const [nestId, inNest] of again) {
        const { value, label } = await counts.read(nestId, () => lookUp(inNest));
        inNest.forEach((id, index) => {
          const item = value[index]!;
          if (!isItem(item)) answers.set(id, { value: item, label: null });
          else if (item.nestId === nestId) answers.set(id, { value: item, label });
          // The item is now in a different Nest, so we need a reading from that Nest.
          else left.push(id);
        });
      }
    }
    return answers;
  }

  function findShared(id: string): Promise<Counted> {
    const at = position();
    const pending = finding.get(id);
    if (pending?.at === at) return pending.answer;
    const started = { at, answer: findCounted([id]).then((answers) => answers.get(id)!) };
    finding.set(id, started);
    const done = () => {
      if (finding.get(id) === started) finding.delete(id);
    };
    started.answer.then(done, done);
    return started.answer;
  }

  app.get<{ Params: NestParams; Querystring: PathQuery & EntryQuery & SeenQuery }>(
    "/v1/nests/:nestId/items/by-path",
    {
      schema: { params: nestParamsSchema, querystring: byPathQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { path, entry } = request.query;
        if (entry !== undefined) return findTrashedItemByPath(nest.rootPath, entry, path);
        // If the lookup fails, check the trash at the path we actually tried.
        let at = path;
        try {
          return await sendFollowed(reply, counts, nest.id, request.query, async (followed) => {
            at = followed;
            return findItemByPath(nest.rootPath, followed, {
              idMap: await idMaps.get(nest),
              headCache,
            });
          });
        } catch (error) {
          if (!(error instanceof ContentInspectError && error.code === "not-found")) throw error;
          // Nothing is there: say when the trash holds it, or a folder it was in.
          const trashed = await findTrashedAtPath(nest.rootPath, posix.normalize(at));
          if (!trashed) throw error;
          const { status, body } = errorReply(error);
          return reply.code(status).send({ error: { ...body.error, ...trashed } });
        }
      }),
  );

  // A read. It's a `POST` because many long paths wouldn't fit in an address.
  app.post<{ Params: NestParams; Body: FactsBody }>(
    "/v1/nests/:nestId/items/facts",
    {
      schema: { params: nestParamsSchema, body: factsBodySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { hidden } = await readWebListSettings(homePath, false);
        const idMap = await idMaps.get(nest);
        const facts = await readItemFacts(nest.rootPath, request.body.paths, {
          idMap,
          hidden,
          headCache,
          lastItems,
          trashedIds,
        });
        return { items: Object.fromEntries(facts) } satisfies ItemFactsByPath;
      }),
  );

  // A `POST` because it can write the ID into the item's frontmatter or a record.
  app.post<{ Params: NestParams; Body: PathQuery & SeenQuery }>(
    "/v1/nests/:nestId/items/identify",
    {
      schema: { params: nestParamsSchema, body: identifyBodySchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        // Resolve the path before loading the ID map inside the queued task. Otherwise, a rename
        // can leave the map pointing to the old path and make the page look like a copy.
        const ensured = await moves.share(nest.id, async () => {
          const path = counts.follow(nest.id, request.body.path, request.body.seen);
          return ensureItemId(nest.rootPath, path, { idMap: await idMaps.get(nest) });
        });
        // The kept map lacks the new ID until the watcher reports the write.
        if (ensured.created) idMaps.forget(nest.id);
        return ensured;
      }),
  );

  app.get<{ Querystring: IdsQuery }>(
    "/v1/items",
    { schema: { querystring: idsQuerySchema } },
    // A batch can span Nests, so each item needs its own Nest’s reading.
    async (request): Promise<ItemsById> => {
      const asked = [...new Set(request.query.ids.split(","))];
      // The ID maps hold the lowercase UUIDs Nido writes and match them exactly.
      const uuid = (id: string) => expandId(id) ?? id.toLowerCase();
      const ids = [...new Set(asked.map(uuid))];
      const answers = await findCounted(ids);
      // Each answer under the ID as the caller wrote it, in the order asked.
      const items: ItemsById["items"] = {};
      const unreadable: string[] = [];
      for (const id of asked) {
        const { value, label } = answers.get(uuid(id))!;
        items[id] = isItem(value) ? { ...value, seen: label! } : null;
        if (isOldIdRecordsError(value)) unreadable.push(id);
      }
      return { items, ...(unreadable.length > 0 && { unreadable }) };
    },
  );

  app.get<{ Params: IdParams }>(
    "/v1/items/:id",
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const { value: found, label } = await findShared(request.params.id);
      if (isOldIdRecordsError(found)) throw found;
      if (isItem(found)) return reply.header(MOVE_COUNT_HEADER, label!).send(found);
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

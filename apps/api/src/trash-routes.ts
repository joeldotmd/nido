import {
  deleteItem,
  deleteTrashEntry,
  describeDelete,
  describeTrashedDelete,
  emptyTrash,
  ifNameTaken,
  listTrash,
  moveToTrash,
  readTrashedItem,
  restoreFromTrash,
  TRASH_SHOWS,
  type ContentReadWithTrash,
  type DeleteItemResult,
  type DeletePreview,
  type TrashEntry,
  type TrashListItem,
  type TrashRestoreResult,
  type TrashShow,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { errorReply } from "./error-reply.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { NestQueue } from "./nest-queue.js";
import {
  nestParamsSchema,
  pathSchema,
  withRegisteredNest,
  type NestParams,
  type PathQuery,
} from "./registered-nest.js";
import { readDuplicateNames, readTrashRetention, type TrashRetention } from "./web-settings.js";

type TrashRoutesOptions = {
  homePath: string;
  idMaps: Pick<KeptIdMaps, "forget">;
  moves?: NestQueue;
};

/**
 * `{ path }` and nothing else. Fastify removes a property `additionalProperties: false` doesn't
 * allow, and goes on; a schema that no value matches refuses the body with 400 instead.
 */
const trashBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  required: ["path"],
  properties: { path: { type: "string", minLength: 1 } },
} as const;

type EntryParams = NestParams & { entryId: string };
type RestoreBody = { ifTaken?: "keep-both" | "replace" };

/** The Nest and a trash entry's ID, a UUIDv7. */
const entryParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["nestId", "entryId"],
  properties: {
    ...nestParamsSchema.properties,
    entryId: {
      type: "string",
      pattern:
        "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-7[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$",
    },
  },
} as const;

/**
 * `{ ifTaken }` and nothing else, as `trashBodySchema` refuses other properties. A request with no
 * body is taken as `{}` before this checks it.
 */
const restoreBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  properties: { ifTaken: { type: "string", enum: ["keep-both", "replace"] } },
} as const;

/** `?show=pages` and the like: one list's Trash, as the Web's switch shows it. */
type ShowQuery = { show?: TrashShow };

const showQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: { show: { type: "string", enum: [...TRASH_SHOWS] } },
} as const;

type ConfirmedBody = { confirmed?: boolean };
type DeleteItemBody = ConfirmedBody & { path: string };

/**
 * `confirmed` is a boolean, not `const: true`: a call without it reaches Core, which refuses it
 * with its own code and sentence (`not-confirmed`). Closed as `trashBodySchema` is. A `DELETE`
 * with no body is taken as `{}` before this checks it.
 */
const confirmedBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  properties: { confirmed: { type: "boolean" } },
} as const;

type EmptyTrashBody = ConfirmedBody & { entryIds?: string[] };

/**
 * `confirmedBodySchema`, and with `confirmed: true` the entry IDs the question counted, which are
 * all that goes: `emptyTrash` keeps an item trashed while the question was open.
 */
const emptyTrashBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  properties: {
    ...confirmedBodySchema.properties,
    entryIds: { type: "array", items: { type: "string" } },
  },
  if: { required: ["confirmed"], properties: { confirmed: { const: true } } },
  then: { required: ["entryIds"] },
} as const;

const deleteItemBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  required: ["path"],
  properties: { path: { type: "string", minLength: 1 }, confirmed: { type: "boolean" } },
} as const;

/**
 * The trash routes: move to trash, list, read, restore and delete for good. A delete takes an item,
 * one trash entry, or exactly the entries the "Empty trash" question counted. Listing and emptying
 * accept `?show=` for one list's Trash. Core refuses a delete without `confirmed: true`. What the
 * question before a delete needs (the item's kind, how many items a folder holds and the
 * version-history sentence) is read first, changing nothing.
 */
export async function registerTrashRoutes(
  app: FastifyInstance,
  options: TrashRoutesOptions,
): Promise<void> {
  const { homePath, idMaps, moves = new NestQueue() } = options;

  app.post<{ Params: NestParams; Body: PathQuery }>(
    "/v1/nests/:nestId/trash",
    { schema: { params: nestParamsSchema, body: trashBodySchema } },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ status: "trashed"; nestId: string; entry: TrashEntry }> => {
          const entry = await moves.run(
            nest.id,
            () => moveToTrash(nest.rootPath, request.body.path, { authority: "local-api" }),
            [request.body.path],
          );
          // The item and what it held have left the Nest: drop what's kept about them.
          idMaps.forget(nest.id);
          return { status: "trashed", nestId: nest.id, entry };
        },
      ),
  );

  app.get<{ Params: NestParams; Querystring: ShowQuery }>(
    "/v1/nests/:nestId/trash",
    { schema: { params: nestParamsSchema, querystring: showQuerySchema } },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (
          nest,
        ): Promise<{ nestId: string; retention: TrashRetention; entries: TrashListItem[] }> => {
          const retention = await readTrashRetention(homePath);
          return {
            nestId: nest.id,
            retention,
            entries: await listTrash(nest.rootPath, { retention, show: request.query.show }),
          };
        },
      ),
  );

  app.get<{ Params: EntryParams }>(
    "/v1/nests/:nestId/trash/:entryId/item",
    { schema: { params: entryParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<ContentReadWithTrash> =>
          readTrashedItem(nest.rootPath, request.params.entryId, {
            retention: await readTrashRetention(homePath),
          }),
      ),
  );

  app.post<{ Params: EntryParams; Body: RestoreBody }>(
    "/v1/nests/:nestId/trash/:entryId/restore",
    {
      schema: { params: entryParamsSchema, body: restoreBodySchema },
      preValidation: async (request) => {
        request.body ??= {};
      },
    },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ status: "restored"; nestId: string } & TrashRestoreResult> => {
          try {
            // Without a choice, the Duplicate names setting decides.
            const ifTaken = ifNameTaken(request.body.ifTaken, await readDuplicateNames(homePath));
            const result = await moves.run(
              nest.id,
              () =>
                restoreFromTrash(nest.rootPath, request.params.entryId, {
                  authority: "local-api",
                  ifTaken,
                }),
              // Only a restore that replaces an existing item can displace an upload folder. Other
              // restores can proceed while files arrive.
              ifTaken === "replace" ? undefined : [],
            );
            return { status: "restored", nestId: nest.id, ...result };
          } finally {
            // The item and what it holds are back, and a replaced item has left. A restore that
            // fails after Replace has still moved the other item to trash, so forget then too.
            idMaps.forget(nest.id);
          }
        },
      ),
  );

  app.get<{ Params: NestParams; Querystring: PathQuery }>(
    "/v1/nests/:nestId/items/delete-preview",
    { schema: { params: nestParamsSchema, querystring: pathSchema } },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ nestId: string } & DeletePreview> => ({
          nestId: nest.id,
          ...(await describeDelete(nest.rootPath, request.query.path)),
        }),
      ),
  );

  app.get<{ Params: EntryParams }>(
    "/v1/nests/:nestId/trash/:entryId/delete-preview",
    { schema: { params: entryParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ nestId: string } & DeletePreview> => ({
          nestId: nest.id,
          ...(await describeTrashedDelete(nest.rootPath, request.params.entryId)),
        }),
      ),
  );

  app.post<{ Params: NestParams; Body: DeleteItemBody }>(
    "/v1/nests/:nestId/items/delete",
    { schema: { params: nestParamsSchema, body: deleteItemBodySchema } },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ status: "deleted"; nestId: string } & DeleteItemResult> => {
          try {
            const result = await moves.run(
              nest.id,
              () =>
                deleteItem(nest.rootPath, request.body.path, {
                  authority: "local-api",
                  confirmed: request.body.confirmed,
                }),
              [request.body.path],
            );
            return { status: "deleted", nestId: nest.id, ...result };
          } finally {
            // The item and what it held are gone, or part of it when the delete stops part of the
            // way: drop what's kept about them either way.
            idMaps.forget(nest.id);
          }
        },
      ),
  );

  app.delete<{ Params: EntryParams; Body: ConfirmedBody }>(
    "/v1/nests/:nestId/trash/:entryId",
    {
      schema: { params: entryParamsSchema, body: confirmedBodySchema },
      preValidation: async (request) => {
        request.body ??= {};
      },
    },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (
          nest,
        ): Promise<{ status: "deleted"; nestId: string; entryId: string; path: string }> => {
          const { entryId, path } = await deleteTrashEntry(nest.rootPath, request.params.entryId, {
            authority: "local-api",
            confirmed: request.body.confirmed,
          });
          return { status: "deleted", nestId: nest.id, entryId, path };
        },
      ),
  );

  app.delete<{ Params: NestParams; Querystring: ShowQuery; Body: EmptyTrashBody }>(
    "/v1/nests/:nestId/trash",
    {
      schema: {
        params: nestParamsSchema,
        querystring: showQuerySchema,
        body: emptyTrashBodySchema,
      },
      preValidation: async (request) => {
        request.body ??= {};
      },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { deleted, stopped } = await emptyTrash(nest.rootPath, {
          authority: "local-api",
          confirmed: request.body.confirmed,
          entryIds: request.body.entryIds ?? [],
          show: request.query.show,
        });
        if (stopped === null) return { status: "emptied", nestId: nest.id, deleted };
        // Stopped part of the way: the error, with how many went before it.
        const { status, body } = errorReply(stopped);
        return reply.code(status).send({ ...body, deleted });
      }),
  );
}

import {
  deleteItem,
  deleteTrashEntry,
  deletePreviewAction,
  emptyTrash,
  ifNameTaken,
  runAction,
  TRASH_SHOWS,
  trashAddAction,
  TrashError,
  trashListAction,
  trashRestoreAction,
  trashShowAction,
  type ActionTurn,
  type DeleteItemResult,
  type DeletePreview,
  type ReadAnswer,
  type RecordedTrashRestore,
  type RegisteredNest,
  type TrashEntry,
  type TrashListItem,
  type TrashShow,
} from "@nido/core";
import type { FastifyInstance, FastifyReply } from "fastify";
import { takeTurn } from "./action-turn.js";
import { errorReply } from "./error-reply.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { NestQueue } from "./nest-queue.js";
import { unsureUnlessNothing } from "./path-changes.js";
import {
  hintFor,
  MOVE_COUNT_HEADER,
  PathLog,
  seenProperty,
  sendFollowed,
  type SeenQuery,
} from "./path-log.js";
import {
  nestParamsSchema,
  pathSchema,
  withRegisteredNest,
  type NestParams,
  type PathQuery,
} from "./registered-nest.js";
import { readDuplicateNames, readTrashRetention, type TrashRetention } from "./web-settings.js";
import { askedBy } from "./change-sender.js";

type TrashRoutesOptions = {
  homePath: string;
  idMaps: Pick<KeptIdMaps, "forget">;
  moves?: NestQueue;
  counts?: PathLog;
};

/**
 * `{ path }` and nothing else. Fastify removes a property `additionalProperties: false` doesn't
 * allow, and goes on; a schema that no value matches refuses the body with 400 instead.
 */
const trashBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  required: ["path"],
  properties: { path: { type: "string", minLength: 1 }, ...seenProperty },
} as const;

/** Query parameters for a path and its optional reading. */
const pathSeenSchema = {
  ...pathSchema,
  properties: { ...pathSchema.properties, ...seenProperty },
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
type DeleteItemBody = ConfirmedBody & SeenQuery & { path: string };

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
  properties: {
    path: { type: "string", minLength: 1 },
    confirmed: { type: "boolean" },
    ...seenProperty,
  },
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
  const { homePath, idMaps, moves = new NestQueue(), counts = new PathLog() } = options;

  const nestFolder = ({ rootPath }: RegisteredNest) => ({ folder: rootPath, nestRoot: rootPath });

  async function counted<Answer>(
    nest: RegisteredNest,
    reply: FastifyReply,
    task: () => Promise<Answer>,
    hooks: Parameters<typeof counts.during<Answer>>[2],
  ): Promise<Answer> {
    const { value, label } = await counts.during(nest.id, task, hooks);
    reply.header(MOVE_COUNT_HEADER, label);
    return value;
  }

  /**
   * Follow the item until its turn to move to trash or be deleted permanently.
   * Deletion can stop partway, so require a fresh reading unless we know nothing changed.
   */
  const leaving = (
    nest: RegisteredNest,
    { path, seen }: PathQuery & SeenQuery,
    reply: FastifyReply,
  ) => {
    const follow = () => counts.follow(nest.id, path, seen);
    return {
      currentPath: follow,
      inTurn: <Answer>(turn: ActionTurn, task: () => Promise<Answer>) =>
        takeTurn(moves, nest.id, turn, async () => {
          const from = follow();
          return counted(nest, reply, task, {
            // The item and what it held have left the Nest: drop what's kept about them.
            after: () => idMaps.forget(nest.id),
            changes: () => [{ kind: "gone", paths: [from] }],
            failed: unsureUnlessNothing(from),
          });
        }),
    };
  };

  app.post<{ Params: NestParams; Body: PathQuery & SeenQuery }>(
    "/v1/nests/:nestId/trash",
    {
      schema: { params: nestParamsSchema, body: trashBodySchema },
    },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ status: "trashed"; nestId: string; entry: TrashEntry }> => {
          const entry = await runAction(
            trashAddAction,
            { path: request.body.path },
            { ...askedBy(request), ...nestFolder(nest), ...leaving(nest, request.body, reply) },
          );
          return { status: "trashed", nestId: nest.id, entry };
        },
      ),
  );

  app.get<{ Params: NestParams; Querystring: ShowQuery }>(
    "/v1/nests/:nestId/trash",
    {
      schema: { params: nestParamsSchema, querystring: showQuerySchema },
    },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (
          nest,
        ): Promise<{ nestId: string; retention: TrashRetention; entries: TrashListItem[] }> => {
          const retention = await readTrashRetention(homePath);
          const { entries } = await runAction(
            trashListAction,
            { show: request.query.show },
            { ...nestFolder(nest), trashRetention: retention },
          );
          return { nestId: nest.id, retention, entries };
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
        async (nest): Promise<ReadAnswer> =>
          runAction(
            trashShowAction,
            { entryId: request.params.entryId },
            { ...nestFolder(nest), trashRetention: await readTrashRetention(homePath) },
          ),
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
        async (nest): Promise<{ status: "restored"; nestId: string } & RecordedTrashRestore> => {
          const { ifTaken } = request.body;
          const duplicateNames = await readDuplicateNames(homePath);
          const result = await runAction(
            trashRestoreAction,
            { entryId: request.params.entryId, ifTaken },
            {
              ...askedBy(request),
              ...nestFolder(nest),
              duplicateNames,
              inTurn: (turn, task) =>
                takeTurn(moves, nest.id, turn, () =>
                  counted(nest, reply, task, {
                    // The item and what it holds are back, and a replaced item has left. A restore
                    // that fails after Replace has still moved the other item to trash, so forget
                    // then too.
                    after: () => idMaps.forget(nest.id),
                    // Mark only the replaced item as gone. Use its original path because the
                    // restored name can differ in case.
                    changes: (restored) =>
                      restored.replaced ? [{ kind: "gone", paths: [restored.replaced.path] }] : [],
                    // If a failed restore identifies the item it sent to the trash, mark that path
                    // as gone. If Replace may have displaced an unknown item, require fresh
                    // readings throughout the Nest.
                    failed: (error) => {
                      if (error instanceof TrashError && error.replaced !== null) {
                        return [{ kind: "gone", paths: [error.replaced] }];
                      }
                      return ifNameTaken(ifTaken, duplicateNames) === "replace"
                        ? unsureUnlessNothing(".")(error)
                        : [];
                    },
                  }),
                ),
            },
          );
          return { status: "restored", nestId: nest.id, ...result };
        },
      ),
  );

  app.get<{ Params: NestParams; Querystring: PathQuery & SeenQuery }>(
    "/v1/nests/:nestId/items/delete-preview",
    {
      schema: { params: nestParamsSchema, querystring: pathSeenSchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, (nest) =>
        sendFollowed(
          reply,
          counts,
          nest.id,
          request.query,
          async (path): Promise<{ nestId: string } & DeletePreview> => ({
            nestId: nest.id,
            ...(await runAction(deletePreviewAction, { path }, nestFolder(nest))),
          }),
        ),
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
          ...(await runAction(
            deletePreviewAction,
            { entryId: request.params.entryId },
            nestFolder(nest),
          )),
        }),
      ),
  );

  app.post<{ Params: NestParams; Body: DeleteItemBody }>(
    "/v1/nests/:nestId/items/delete",
    {
      schema: { params: nestParamsSchema, body: deleteItemBodySchema },
    },
    async (request, reply) =>
      withRegisteredNest(
        homePath,
        request.params.nestId,
        reply,
        async (nest): Promise<{ status: "deleted"; nestId: string } & DeleteItemResult> => {
          const { value: result, label } = await moves.run(
            nest.id,
            () => {
              const path = counts.follow(nest.id, request.body.path, request.body.seen);
              return counts.during(
                nest.id,
                () =>
                  deleteItem(nest.rootPath, path, {
                    ...askedBy(request),
                    confirmed: request.body.confirmed,
                  }),
                {
                  // The item and what it held are gone, or part of it when the delete stops part
                  // of the way: drop what's kept about them either way.
                  after: () => idMaps.forget(nest.id),
                  changes: () => [{ kind: "gone", paths: [path] }],
                  failed: unsureUnlessNothing(path),
                },
              );
            },
            hintFor(counts, nest.id, request.body.path, request.body.seen),
          );
          reply.header(MOVE_COUNT_HEADER, label);
          return { status: "deleted", nestId: nest.id, ...result };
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
          // Deleting a page can finish an interrupted undo of a block move.
          // The undo writes to other pages in the Nest.
          const { entryId, path } = await moves.run(
            nest.id,
            () =>
              deleteTrashEntry(nest.rootPath, request.params.entryId, {
                ...askedBy(request),
                confirmed: request.body.confirmed,
              }),
            [],
          );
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
          ...askedBy(request),
          confirmed: request.body.confirmed,
          entryIds: request.body.entryIds ?? [],
          show: request.query.show,
          // Give each entry its own turn so saves can run between removals.
          inTurn: (task) => moves.run(nest.id, task, []),
        });
        if (stopped === null) return { status: "emptied", nestId: nest.id, deleted };
        // Stopped part of the way: the error, with how many went before it.
        const { status, body } = errorReply(stopped);
        return reply.code(status).send({ ...body, deleted });
      }),
  );
}

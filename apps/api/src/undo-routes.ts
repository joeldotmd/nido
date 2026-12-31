import {
  createId,
  isValidUuidv7,
  readPathsUndoChanges,
  readUndoEnd,
  runAction,
  undoAction,
  type ApiErrorBody,
  type undoChange,
  type UndoAnswer,
  type UndoBody,
  type UndoStarted,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { askedBy } from "./change-sender.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { createKeptUndos, type KeptUndo } from "./kept-undos.js";
import { sendError } from "./move-routes.js";
import type { NestQueue } from "./nest-queue.js";
import { MOVE_COUNT_HEADER, type PathLog } from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { registerUndoRecoverRoute } from "./undo-recover-routes.js";
import { createUndoRunner, endAnswer, placesOf } from "./undo-run.js";

type UndoRoutesOptions = {
  homePath: string;
  idMaps: Pick<KeptIdMaps, "forget">;
  moves: NestQueue;
  counts: PathLog;
  /** Core's undo. Tests pass one they can look into. */
  undo?: typeof undoChange;
};

type UndoParams = NestParams & { id: string };

/** Accept only `changeId` and an optional `id` for the undo itself. */
const undoBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  required: ["changeId"],
  properties: {
    changeId: { type: "string", minLength: 1 },
    id: { type: "string", minLength: 1 },
  },
} as const;

const undoParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["nestId", "id"],
  properties: { ...nestParamsSchema.properties, id: { type: "string", minLength: 1 } },
} as const;

/**
 * If the first response was lost, `waitedMs` tells the API how long ago the client sent the
 * request. If the API can’t find the result, it uses `changeId` to look up the item from the
 * original change.
 */
const undoQuerySchema = {
  type: "object",
  properties: {
    waitedMs: { type: "integer", minimum: 0 },
    changeId: { type: "string", minLength: 1 },
  },
} as const;

/**
 * Checking links across the Nest can outlast a proxy timeout, so `POST /v1/nests/:nestId/undos`
 * returns an undo ID while Core works in the background. Poll `GET /v1/nests/:nestId/undos/:id` for
 * the result. Submit the completed undo's ID to redo the change.
 */
export async function registerUndoRoutes(
  app: FastifyInstance,
  { homePath, idMaps, moves, counts, undo }: UndoRoutesOptions,
): Promise<void> {
  const undos = createKeptUndos();
  const run = createUndoRunner({ homePath, idMaps, moves, counts, undos });
  registerUndoRecoverRoute(app, { homePath, undos, run });

  app.post<{ Params: NestParams; Body: UndoBody }>(
    "/v1/nests/:nestId/undos",
    { schema: { params: nestParamsSchema, body: undoBodySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { changeId, id = createId() } = request.body;
        if (!isValidUuidv7(id)) return sendError(reply, 400, "invalid-request");
        // The API already told the client this request never arrived. Don’t let it run now.
        if (undos.isTurnedAway(id)) return sendError(reply, 409, "undo-not-received");
        const started: UndoStarted = { id };
        if (undos.arrived(id)) return reply.code(202).send(started);
        const kept = undos.start(nest.id, id);
        // A retry after a restart can refer to an undo that already ran. Look for its result before
        // starting another one.
        if (request.body.id !== undefined) {
          const before = await readUndoEnd(nest.rootPath, id).catch(() => null);
          if (before) {
            undos.end(kept, await endAnswer(nest, id, before));
            return reply.code(202).send(started);
          }
          // Redo uses the undo ID to find the change to reverse. Sharing an ID would make that
          // lookup ambiguous.
          if (await readPathsUndoChanges(nest.rootPath, id).catch(() => null)) {
            undos.end(kept, { id, state: "failed", error: { code: "invalid-request" } });
            return sendError(reply, 400, "invalid-request");
          }
        }
        await run({ nest, kept, changeId }, (context) =>
          runAction(
            undoAction,
            { changeId },
            { ...context, ...askedBy(request), undoId: id, undo },
          ),
        );
        return reply.code(202).send(started);
      }),
  );

  app.get<{ Params: UndoParams; Querystring: { waitedMs?: number; changeId?: string } }>(
    "/v1/nests/:nestId/undos/:id",
    { schema: { params: undoParamsSchema, querystring: undoQuerySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { id } = request.params;
        const answerOf = (kept: KeptUndo): UndoAnswer => {
          // Return the move count saved at completion. Later changes may have advanced the count.
          if (kept.ended?.label !== undefined) reply.header(MOVE_COUNT_HEADER, kept.ended.label);
          return kept.ended?.answer ?? { id, state: "running", moveId: kept.moveId };
        };
        const kept = undos.get(nest.id, id);
        if (kept) return answerOf(kept);
        // Check disk in case the result expired from the cache or the API stopped partway through
        // the undo.
        const end = await readUndoEnd(nest.rootPath, id);
        if (end) return endAnswer(nest, id, end);
        // Check again before rejecting a late request. It may have arrived while we were reading
        // from disk.
        const late = undos.get(nest.id, id);
        if (late) return answerOf(late);
        const { waitedMs, changeId } = request.query;
        const never = waitedMs !== undefined && undos.turnAway(id, waitedMs);
        if (never) return sendError(reply, 404, "undo-not-received");
        if (changeId === undefined || undos.arrived(id)) {
          return sendError(reply, 404, "undo-not-found");
        }
        // Reject late requests with this ID before looking up the item, so the request can’t move
        // it after we report its location.
        undos.close(id);
        const body: ApiErrorBody = {
          error: { code: "undo-not-found", ...(await placesOf(nest, id, changeId)) },
        };
        return reply.code(404).send(body);
      }),
  );
}

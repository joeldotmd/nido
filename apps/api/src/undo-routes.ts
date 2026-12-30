import {
  createId,
  isValidUuidv7,
  readPathsUndoChanges,
  readUndoEnd,
  readUndoPlaces,
  undoChange,
  UndoError,
  type ApiErrorBody,
  type RegisteredNest,
  type UndoAction,
  type UndoAnswer,
  type UndoBody,
  type UndoPlaces,
  type UndoStarted,
  type UndoStep,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { askedBy } from "./change-sender.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { createKeptUndos, type KeptUndo } from "./kept-undos.js";
import { sendError, thrownAnswer } from "./move-routes.js";
import type { NestQueue } from "./nest-queue.js";
import { MOVE_COUNT_HEADER, type PathChange, type PathLog } from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";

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
 * Record moves as `moved` and moves to trash as `gone`. Restoring an item or reverting a title
 * leaves existing paths valid.
 */
function stepChanges(step: UndoStep): PathChange[] {
  if (step.action === "move") return [{ kind: "moved", from: step.from, to: step.to }];
  return step.action === "trash" ? [{ kind: "gone", paths: [step.path] }] : [];
}

/**
 * A listing may have shown a partial copy at the destination. After rollback, mark only that path
 * as gone. If the move stopped partway, either path may have changed. A refusal before the move
 * starts leaves both paths valid.
 */
function failedStepChanges(action: UndoAction, error: unknown): PathChange[] {
  if (action.action !== "move") return [];
  const ended = error instanceof UndoError ? error.moveEnded : "stopped";
  if (ended === "rolled-back") return [{ kind: "gone", paths: [action.to] }];
  return ended === "stopped" ? [{ kind: "unsure", paths: [action.from, action.to] }] : [];
}

/** Omit `places` if the lookup fails. A successful lookup can still return `item: null`. */
async function placesOf(
  nest: RegisteredNest,
  id: string,
  changeId: string,
): Promise<{ places?: UndoPlaces }> {
  const places = await readUndoPlaces(nest.rootPath, id, changeId).catch(() => null);
  return places ? { places } : {};
}

function failedAnswer(
  nest: RegisteredNest,
  id: string,
  error: unknown,
  places: { places?: UndoPlaces },
): UndoAnswer {
  const failed = thrownAnswer(nest, error);
  if (!(error instanceof UndoError)) return { id, state: "failed", error: failed };
  return {
    id,
    state: "failed",
    error: { ...failed, ...(error.reason && { cause: error.reason }) },
    ...places,
    ...(error.partial && { steps: error.partial.steps }),
  };
}

/**
 * Report a saved result as complete and a journal without a result as incomplete. Keep the steps
 * that finished.
 */
async function endAnswer(
  nest: RegisteredNest,
  end: NonNullable<Awaited<ReturnType<typeof readUndoEnd>>>,
): Promise<UndoAnswer> {
  if ("complete" in end) return { state: "complete", ...end.complete };
  const { id, undid, steps } = end.stopped;
  const places = await placesOf(nest, id, undid);
  return { id, state: "failed", error: { code: "incomplete" }, ...places, steps };
}

/**
 * Checking links across the Nest can outlast a proxy timeout, so `POST /v1/nests/:nestId/undos`
 * returns an undo ID while Core works in the background. Poll `GET /v1/nests/:nestId/undos/:id` for
 * the result. Submit the completed undo's ID to redo the change.
 */
export async function registerUndoRoutes(
  app: FastifyInstance,
  { homePath, idMaps, moves, counts, undo = undoChange }: UndoRoutesOptions,
): Promise<void> {
  const undos = createKeptUndos();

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
            undos.end(kept, await endAnswer(nest, before));
            return reply.code(202).send(started);
          }
          // Redo uses the undo ID to find the change to reverse. Sharing an ID would make that
          // lookup ambiguous.
          if (await readPathsUndoChanges(nest.rootPath, id).catch(() => null)) {
            undos.end(kept, { id, state: "failed", error: { code: "invalid-request" } });
            return sendError(reply, 400, "invalid-request");
          }
        }
        // A running change may have no record yet. Pass `undefined` to wait for all uploads when
        // the paths are unknown. An empty list would skip that wait.
        // A folder can reappear before the undo finishes. Make uploads into that folder wait too,
        // since a new file could interrupt the undo.
        const affected = await readPathsUndoChanges(nest.rootPath, changeId).catch(() => null);
        let places: { places?: UndoPlaces } = {};
        void moves
          .run(
            nest.id,
            async () => {
              const result = await undo(nest.rootPath, changeId, {
                ...askedBy(request),
                id,
                onMove: (moveId) => {
                  kept.moveId = moveId;
                },
                // Log each step separately. A list read during a restore must distinguish the
                // restored item from the one that just moved away.
                aroundStep: async (action, run) => {
                  const { value: step } = await counts.during(nest.id, run, {
                    after: () => idMaps.forget(nest.id),
                    changes: stepChanges,
                    failed: (error) => failedStepChanges(action, error),
                  });
                  kept.moveId = null;
                  return step;
                },
              }).catch(async (error: unknown) => {
                // Read the location before the next queued change can move the item again.
                if (error instanceof UndoError && error.code === "incomplete") {
                  places = await placesOf(nest, id, changeId);
                }
                throw error;
              });
              // Capture the move count before the next queued change can advance it.
              return { result, label: counts.label(nest.id) };
            },
            affected ?? undefined,
          )
          .then(
            ({ result, label }) => undos.end(kept, { state: "complete", ...result }, label),
            (error: unknown) => undos.end(kept, failedAnswer(nest, id, error, places)),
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
        if (end) return endAnswer(nest, end);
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

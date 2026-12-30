import { realpath } from "node:fs/promises";
import {
  createId,
  EarlierUndoInterrupted,
  isValidUuidv7,
  journalRelativePath,
  loadRegisteredNests,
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
import { fromNestTop, sendError, thrownAnswer } from "./move-routes.js";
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

/** Steps default to the current Nest unless the move crossed Nest boundaries. */
function nestsOf(step: UndoStep | UndoAction, ownId: string): string[] {
  if (step.action === "retitle" || step.action === "move-blocks") return [ownId];
  if (step.action !== "move") return [step.nestId ?? ownId];
  return [...new Set([step.fromNestId ?? ownId, step.toNestId ?? ownId])];
}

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
 * leaves existing paths valid. For a move between Nests, mark the source path as `gone`.
 * Existing paths in the target Nest stay valid.
 */
function stepChanges(step: UndoStep, nestId: string): PathChange[] {
  if (step.action === "move") {
    if (step.fromNestId === step.toNestId) return [{ kind: "moved", from: step.from, to: step.to }];
    return step.fromNestId === nestId ? [{ kind: "gone", paths: [step.from] }] : [];
  }
  return step.action === "trash" ? [{ kind: "gone", paths: [step.path] }] : [];
}

/**
 * A listing may have shown a partial copy at the destination. After rollback, mark only that path
 * as gone. If the move stopped partway, either path may have changed. A refusal before the move
 * starts leaves both paths valid. For moves between Nests, log only the path in the current Nest.
 */
function failedStepChanges(action: UndoAction, nestId: string, error: unknown): PathChange[] {
  if (action.action !== "move") return [];
  const ended = error instanceof UndoError ? error.moveEnded : "stopped";
  const isBetween = action.fromNestId !== action.toNestId;
  const from = !isBetween || action.fromNestId === nestId ? [action.from] : [];
  const to = !isBetween || action.toNestId === nestId ? [action.to] : [];
  if (ended === "rolled-back") return to.length > 0 ? [{ kind: "gone", paths: to }] : [];
  return ended === "stopped" ? [{ kind: "unsure", paths: [...from, ...to] }] : [];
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
  other: RegisteredNest | null,
  id: string,
  error: unknown,
  places: { places?: UndoPlaces },
): UndoAnswer {
  const failed = thrownAnswer(nest, error);
  if (other && failed.message !== undefined) failed.message = fromNestTop(other, failed.message);
  if (!(error instanceof UndoError)) return { id, state: "failed", error: failed };
  return {
    id,
    state: "failed",
    error: {
      ...failed,
      ...(error.reason && { cause: error.reason }),
      ...(error instanceof EarlierUndoInterrupted &&
        error.isDamaged && { damagedFile: journalRelativePath(error.undoId) }),
    },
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
  id: string,
  end: NonNullable<Awaited<ReturnType<typeof readUndoEnd>>>,
): Promise<UndoAnswer> {
  if ("complete" in end) return { state: "complete", ...end.complete };
  // Without the journal, nobody can say which steps ran or where the item is.
  if (!end.stopped) return { id, state: "failed", error: { code: "incomplete" } };
  const { undid, steps } = end.stopped;
  const places = await placesOf(nest, id, undid);
  return { id, state: "failed", error: { code: "incomplete" }, ...places, steps };
}

/** Look up the other Nest and compare real paths to determine queue order. */
async function otherNest(homePath: string, nest: RegisteredNest, id: string) {
  const other = (await loadRegisteredNests(homePath)).find((entry) => entry.id === id);
  if (!other) return null;
  const [own, others] = await Promise.all([realpath(nest.rootPath), realpath(other.rootPath)]);
  return { nest: other, isFirst: others < own };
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
        // A running change may have no record yet. Pass `undefined` to wait for all uploads when
        // the paths are unknown. An empty list would skip that wait.
        // A folder can reappear before the undo finishes. Make uploads into that folder wait too,
        // since a new file could interrupt the undo.
        const affected = await readPathsUndoChanges(nest.rootPath, changeId, homePath).catch(
          () => null,
        );
        // Wait for both Nests before moving the item back.
        const other =
          affected?.other &&
          (await otherNest(homePath, nest, affected.other.nestId).catch(() => null));
        const paths = affected?.paths;
        const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
          if (!other || !affected?.other) return moves.run(nest.id, task, paths);
          const own = { nestId: nest.id, paths: affected.paths };
          return moves.runInBoth(
            other.isFirst ? [affected.other, own] : [own, affected.other],
            task,
          );
        };
        let places: { places?: UndoPlaces } = {};
        void inTurn(async () => {
          const result = await undo(nest.rootPath, changeId, {
            ...askedBy(request),
            homePath,
            id,
            onMove: (moveId) => {
              kept.moveId = moveId;
            },
            // Log each step separately. A list read during a restore must distinguish the
            // restored item from the one that just moved away.
            aroundStep: async (action, run) => {
              const logged = nestsOf(action, nest.id).reduce(
                (task, nestId) => async () => {
                  const { value } = await counts.during(nestId, task, {
                    after: () => idMaps.forget(nestId),
                    changes: (step) => stepChanges(step, nestId),
                    failed: (error) => failedStepChanges(action, nestId, error),
                  });
                  return value;
                },
                run,
              );
              const step = await logged();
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
        }).then(
          ({ result, label }) => undos.end(kept, { state: "complete", ...result }, label),
          (error: unknown) =>
            undos.end(kept, failedAnswer(nest, other ? other.nest : null, id, error, places)),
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

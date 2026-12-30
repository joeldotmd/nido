import { realpath } from "node:fs/promises";
import {
  createId,
  loadRegisteredNests,
  readPathsUndoChanges,
  readUndoResult,
  undoChange,
  UndoError,
  type RegisteredNest,
  type UndoAction,
  type UndoAnswer,
  type UndoBody,
  type UndoStarted,
  type UndoStep,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { askedBy } from "./change-sender.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { createKeptUndos } from "./kept-undos.js";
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

/** `{ changeId }` and nothing else, closed as the trash routes' bodies are. */
const undoBodySchema = {
  type: "object",
  additionalProperties: { not: {} },
  required: ["changeId"],
  properties: { changeId: { type: "string", minLength: 1 } },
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

function failedAnswer(
  nest: RegisteredNest,
  other: RegisteredNest | null,
  id: string,
  thrown: unknown,
): UndoAnswer {
  const error = thrownAnswer(nest, thrown);
  if (other && error.message !== undefined) error.message = fromNestTop(other, error.message);
  const answer = { id, state: "failed" as const, error };
  return thrown instanceof UndoError && thrown.partial
    ? { ...answer, steps: thrown.partial.steps }
    : answer;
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
        const { changeId } = request.body;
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
        const id = createId();
        const kept = undos.start(nest.id, id);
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
          });
          // Capture the move count before the next queued change can advance it.
          return { result, label: counts.label(nest.id) };
        }).then(
          ({ result, label }) => undos.end(kept, { state: "complete", ...result }, label),
          (error: unknown) =>
            undos.end(kept, failedAnswer(nest, other ? other.nest : null, id, error)),
        );
        const started: UndoStarted = { id };
        return reply.code(202).send(started);
      }),
  );

  app.get<{ Params: UndoParams }>(
    "/v1/nests/:nestId/undos/:id",
    { schema: { params: undoParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { id } = request.params;
        const kept = undos.get(nest.id, id);
        if (!kept) {
          // A completed undo can outlive its cache entry. Read its record from disk.
          const result = await readUndoResult(nest.rootPath, id);
          if (!result) return sendError(reply, 404, "undo-not-found");
          const recorded: UndoAnswer = { state: "complete", ...result };
          return recorded;
        }
        // Return the move count saved at completion. Later changes may have advanced the count.
        if (kept.ended?.label !== undefined) reply.header(MOVE_COUNT_HEADER, kept.ended.label);
        const answer: UndoAnswer = kept.ended?.answer ?? {
          id,
          state: "running",
          moveId: kept.moveId,
        };
        return answer;
      }),
  );
}

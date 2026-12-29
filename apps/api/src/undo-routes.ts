import {
  createId,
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
import type { KeptIdMaps } from "./kept-id-maps.js";
import { createKeptUndos } from "./kept-undos.js";
import { sendError, thrownAnswer } from "./move-routes.js";
import type { NestQueue } from "./nest-queue.js";
import { MOVE_COUNT_HEADER, type PathChange, type PathLog } from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { routeAction } from "./route-actions.js";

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

function failedAnswer(nest: RegisteredNest, id: string, error: unknown): UndoAnswer {
  const answer = { id, state: "failed" as const, error: thrownAnswer(nest, error) };
  return error instanceof UndoError && error.partial
    ? { ...answer, steps: error.partial.steps }
    : answer;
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
    { ...routeAction("content.undo"), schema: { params: nestParamsSchema, body: undoBodySchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { changeId } = request.body;
        // A running change may have no record yet. Pass `undefined` to wait for all uploads when
        // the paths are unknown. An empty list would skip that wait.
        // A folder can reappear before the undo finishes. Make uploads into that folder wait too,
        // since a new file could interrupt the undo.
        const affected = await readPathsUndoChanges(nest.rootPath, changeId).catch(() => null);
        const id = createId();
        const kept = undos.start(nest.id, id);
        void moves
          .run(
            nest.id,
            async () => {
              const result = await undo(nest.rootPath, changeId, {
                authority: "local-api",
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
              });
              // Capture the move count before the next queued change can advance it.
              return { result, label: counts.label(nest.id) };
            },
            affected ?? undefined,
          )
          .then(
            ({ result, label }) => undos.end(kept, { state: "complete", ...result }, label),
            (error: unknown) => undos.end(kept, failedAnswer(nest, id, error)),
          );
        const started: UndoStarted = { id };
        return reply.code(202).send(started);
      }),
  );

  app.get<{ Params: UndoParams }>(
    "/v1/nests/:nestId/undos/:id",
    { ...routeAction("content.read"), schema: { params: undoParamsSchema } },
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

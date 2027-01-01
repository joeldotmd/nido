import { setTimeout } from "node:timers/promises";
import {
  EarlierUndoInterrupted,
  journalRelativePath,
  readUnfinishedUndo,
  runAction,
  StillRunningError,
  undoRecoverAction,
  type ApiErrorBody,
  type UndoStarted,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { askedBy } from "./change-sender.js";
import { errorReply } from "./error-reply.js";
import type { KeptUndos } from "./kept-undos.js";
import { sendError } from "./move-routes.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import type { RunUndo } from "./undo-run.js";

type UndoRecoverRouteOptions = {
  homePath: string;
  /** Share this with the GET route so clients can poll for the result. */
  undos: KeptUndos;
  run: RunUndo;
};

/** Time between checks while another program finishes the undo. */
const RETRY_MS = 500;

const paramsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["nestId", "id"],
  properties: { ...nestParamsSchema.properties, id: { type: "string", minLength: 1 } },
} as const;

/**
 * Like `nido recover <id>`, `POST /v1/nests/:nestId/undos/:id/recover` finishes a stopped undo.
 * Use the Nest where the undo started. Recovery runs in the background. After a 202 response
 * with `{ id }`, poll `GET /v1/nests/:nestId/undos/:id` as you would for a new undo.
 *
 * If there's no unfinished undo, the API returns 404 (`undo-not-found`). It returns 409 if the
 * undo is running (`undo-running`) or the journal can't be read (`unfinished` with `damagedFile`).
 */
export function registerUndoRecoverRoute(
  app: FastifyInstance,
  { homePath, undos, run }: UndoRecoverRouteOptions,
): void {
  app.post<{ Params: NestParams & { id: string } }>(
    "/v1/nests/:nestId/undos/:id/recover",
    { schema: { params: paramsSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { id } = request.params;
        const unfinished = await readUnfinishedUndo(nest.rootPath, id).catch(
          () => "unreadable" as const,
        );
        // Don't await between checking the ID and marking it as running. Two requests
        // could otherwise start the same undo.
        const known = undos.get(nest.id, id);
        if (known && !known.ended) return sendError(reply, 409, "undo-running");
        if (unfinished === "unreadable") {
          const { status, body } = errorReply(new EarlierUndoInterrupted(id, nest.rootPath, true));
          const damaged: ApiErrorBody = {
            error: { ...body.error, cause: "earlier-undo", damagedFile: journalRelativePath(id) },
          };
          return reply.code(status).send(damaged);
        }
        if (!unfinished) return sendError(reply, 404, "undo-not-found");
        if (unfinished.running) return sendError(reply, 409, "undo-running");
        const { undoes: changeId, pendingMove } = unfinished;
        const kept = undos.start(nest.id, id);
        await run({ nest, kept, changeId, pendingMove }, async (context) => {
          for (;;) {
            try {
              return await runAction(
                undoRecoverAction,
                { id },
                { ...context, ...askedBy(request) },
              );
            } catch (error) {
              // Another program may have started recovery while we waited for our turn.
              // Retry to get its result or take over if it stops.
              if (!(error instanceof StillRunningError)) throw error;
              // Each retry logs the pending move's paths again and invalidates earlier listings.
              // Check only the journal while the other process is running.
              do await setTimeout(RETRY_MS);
              while ((await readUnfinishedUndo(nest.rootPath, id).catch(() => null))?.running);
            }
          }
        });
        const started: UndoStarted = { id };
        return reply.code(202).send(started);
      }),
  );
}

import {
  fileErrorCode,
  listUnfinishedTransfers,
  readTransferProgress,
  recoverAction,
  recoverContentTransfer,
  recoverListAction,
  runAction,
} from "@nido/core";
import type { UnfinishedTransfer, UnfinishedTransfers } from "@nido/core/move-review";
import type { FastifyInstance } from "fastify";
import { otherNestOf, takeTurn } from "./action-turn.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { MOVE_PREVIEW_LIMIT, MOVE_PREVIEW_MAX_AGE_MS } from "./move-previews.js";
import { ANOTHER_MOVE_RUNNING, fromNestTop, sendError, thrownAnswer } from "./move-routes.js";
import { NestQueue } from "./nest-queue.js";
import { PathLog } from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";

type TransferRoutesOptions = {
  homePath: string;
  /** The Nests with a move or a finish running, shared with the move routes. */
  movingNests: Set<string>;
  moves?: NestQueue;
  idMaps: Pick<KeptIdMaps, "forget">;
  counts?: PathLog;
};

type TransferParams = NestParams & { id: string };

const transferParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["nestId", "id"],
  properties: { ...nestParamsSchema.properties, id: { type: "string", minLength: 1 } },
} as const;

/** The files a rollback kept, and when it ended. */
type Kept = { nestId: string; id: string; paths: string[]; at: number };

/** A finish the API started: running until Core answers, then why it failed, if it did. */
type Finish = {
  running: boolean;
  /** The transfer as it appeared before recovery began. */
  transfer: UnfinishedTransfer;
  error?: UnfinishedTransfers["transfers"][number]["error"];
};

/**
 * `GET /v1/nests/:nestId/transfers` and `POST /v1/nests/:nestId/transfers/:id/recover`: the Nest's
 * moves and copies that didn't finish, from this API or another process, and finishing one as
 * `nido recover <id>` does. A finish can take as long as a move, so it answers at once and runs in
 * the background; the list says when it's done, since the transfer leaves it. It counts as the
 * Nest's one move while it runs.
 */
export async function registerTransferRoutes(
  app: FastifyInstance,
  options: TransferRoutesOptions,
): Promise<void> {
  const {
    homePath,
    movingNests,
    idMaps,
    moves = new NestQueue(),
    counts = new PathLog(),
  } = options;
  // By Nest and ID. Dropped once the transfer is no longer listed.
  const finishes = new Map<string, Finish>();
  // The transfer leaves the list once it's rolled back, so remember the files it kept. Its audit
  // record names them too.
  let kept: Kept[] = [];
  // Pass `list` and `recover` explicitly so tests can replace the exports from @nido/core.
  const unfinished = async (nestRoot: string) => {
    const context = { folder: nestRoot, nestRoot, list: listUnfinishedTransfers };
    return (await runAction(recoverListAction, {}, context)).transfers;
  };
  const key = (nestId: string, id: string) => `${nestId}/${id}`;

  app.get<{ Params: NestParams }>(
    "/v1/nests/:nestId/transfers",
    { schema: { params: nestParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        // A move can finish after Core reads its record but before the list comes back.
        // Remember which moves we were finishing so the page checks again instead of
        // leaving the Finish move button on screen.
        const finishing = new Set(
          [...finishes].filter(([, finish]) => finish.running).map(([name]) => name),
        );
        const { transfers, unreadable } = await unfinished(nest.rootPath);
        const listed = new Set(transfers.map((transfer) => key(nest.id, transfer.id)));
        for (const [name, finish] of finishes) {
          if (!name.startsWith(`${nest.id}/`) || listed.has(name)) continue;
          // Recovery removes the record before the API saves the kept paths.
          if (finish.running) transfers.push(finish.transfer);
          else finishes.delete(name);
        }
        kept = kept.filter(({ at }) => Date.now() - at < MOVE_PREVIEW_MAX_AGE_MS);
        const keptHere = kept.filter(({ nestId }) => nestId === nest.id);
        const answer: UnfinishedTransfers = {
          transfers: await Promise.all(
            transfers.map(async (transfer) => {
              const finish = finishes.get(key(nest.id, transfer.id));
              const running =
                transfer.running ||
                finish?.running === true ||
                finishing.has(key(nest.id, transfer.id));
              // Read progress from the record so CLI moves, finishes and moves started before a
              // reload all show progress. If the record is unreadable, return null progress and
              // still serve the list.
              if (running) {
                const progress = await readTransferProgress(nest.rootPath, transfer.id).catch(
                  () => null,
                );
                return { ...transfer, running, progress };
              }
              return finish?.error
                ? { ...transfer, running, error: finish.error }
                : { ...transfer, running };
            }),
          ),
          unreadable: unreadable.map((record) => ({
            ...record,
            message: fromNestTop(nest, record.message),
          })),
          ...(keptHere.length > 0 && { kept: keptHere.map(({ id, paths }) => ({ id, paths })) }),
        };
        return answer;
      }),
  );

  app.post<{ Params: TransferParams }>(
    "/v1/nests/:nestId/transfers/:id/recover",
    { schema: { params: transferParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { id } = request.params;
        const { transfers } = await unfinished(nest.rootPath);
        const transfer = transfers.find((candidate) => candidate.id === id);
        if (!transfer) return sendError(reply, 404, "transfer-not-found");
        const name = key(nest.id, id);
        if (transfer.running || finishes.get(name)?.running) {
          return sendError(reply, 409, "transfer-running");
        }
        if (movingNests.has(nest.id)) {
          return sendError(reply, 409, "move-running", ANOTHER_MOVE_RUNNING);
        }
        // Taken before anything awaits, so two finishes sent at once can't both start.
        movingNests.add(nest.id);
        const finish: Finish = { running: true, transfer };
        finishes.set(name, finish);
        // Recovery can complete or undo a move. Mark both paths as uncertain even if recovery
        // fails.
        const unsure = [
          { kind: "unsure" as const, paths: [transfer.sourcePath, transfer.targetPath] },
        ];
        // Queue recovery before replying so later requests can't jump ahead.
        let isQueued = () => {};
        const queued = new Promise<void>((resolve) => (isQueued = resolve));
        void runAction(
          recoverAction,
          { id },
          {
            folder: nest.rootPath,
            nestRoot: nest.rootPath,
            recover: recoverContentTransfer,
            inTurn: async (turn, task) => {
              const run = () =>
                counts.during(nest.id, task, {
                  after: () => idMaps.forget(nest.id),
                  changes: () => unsure,
                  failed: () => unsure,
                });
              const other = await otherNestOf(homePath, nest, turn);
              const running = takeTurn(moves, nest.id, turn, run, other);
              isQueued();
              return (await running).value;
            },
          },
        )
          .then(
            (result) => {
              if (result.status === "interrupted" && result.keptPaths) {
                kept.push({ nestId: nest.id, id, paths: result.keptPaths, at: Date.now() });
                kept = kept.slice(-MOVE_PREVIEW_LIMIT);
              }
              if (result.status === "interrupted" && result.recovery === "required") {
                finish.error = {
                  code: "transfer-interrupted",
                  message: fromNestTop(nest, result.message),
                  systemCode: result.systemCode,
                };
              }
            },
            (error: unknown) => {
              finish.error = { ...thrownAnswer(nest, error), systemCode: fileErrorCode(error) };
            },
          )
          .finally(() => {
            finish.running = false;
            idMaps.forget(nest.id);
            movingNests.delete(nest.id);
            isQueued();
          });
        await queued;
        return reply.code(202).send({ id });
      }),
  );
}

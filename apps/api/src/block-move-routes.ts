import {
  mdastParser,
  moveBlocksToFolder,
  moveBlocksToPage,
  type MoveBlocksOptions,
} from "@nido/core";
import type { MoveBlocksAnswer, MoveBlocksBody } from "@nido/core/content-contract";
import type { FastifyInstance } from "fastify";
import { askedBy } from "./change-sender.js";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { NestQueue } from "./nest-queue.js";
import { MOVE_COUNT_HEADER, PathLog } from "./path-log.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readPageNaming, readWebTableColumnPadding } from "./web-settings.js";

const moveBlocksSchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "revision", "blocks", "target"],
  properties: {
    path: { type: "string", minLength: 1 },
    seen: { type: "string", minLength: 1 },
    revision: { type: "string", minLength: 1 },
    blocks: {
      type: "object",
      additionalProperties: false,
      required: ["parent", "from", "to"],
      properties: {
        parent: { type: ["string", "null"] },
        from: { type: "integer", minimum: 0 },
        to: { type: "integer", minimum: 1 },
      },
    },
    target: { type: "string", minLength: 1 },
    targetSeen: { type: "string", minLength: 1 },
    newPages: { enum: ["each", "one"] },
  },
} as const;

/** Only `moved` and `in-both` mean the destination was written. */
const ANSWER_STATUS: Record<MoveBlocksAnswer["status"], number> = {
  moved: 200,
  "in-both": 200,
  "source-changed": 409,
  "changed-again": 409,
  "read-only": 409,
  "not-permitted": 403,
  "no-such-blocks": 422,
  "cant-remove": 422,
  "same-page": 422,
  "cant-add": 422,
};

/**
 * `POST /v1/nests/:nestId/items/document/move-blocks` appends consecutive blocks to another page or
 * creates new pages in a folder. The response follows `MoveBlocksAnswer`.
 */
export async function registerBlockMoveRoutes(
  app: FastifyInstance,
  options: { homePath: string; idMaps: KeptIdMaps; moves?: NestQueue; counts?: PathLog },
): Promise<void> {
  const { homePath, idMaps, moves = new NestQueue(), counts = new PathLog() } = options;
  app.post<{ Params: NestParams; Body: MoveBlocksBody }>(
    "/v1/nests/:nestId/items/document/move-blocks",
    {
      schema: { params: nestParamsSchema, body: moveBlocksSchema },
    },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, async (nest) => {
        const { path, seen, revision, blocks, target, targetSeen, newPages } = request.body;
        // Run the move exclusively because it can change the source, the destination, and pages
        // that link to the blocks. Uploads can continue because no existing file or folder changes
        // location.
        const { answer, label } = await moves.run(
          nest.id,
          async () => {
            const leaving = { path: counts.follow(nest.id, path, seen), revision, blocks };
            const to = counts.follow(nest.id, target, targetSeen);
            const options: MoveBlocksOptions = {
              parser: mdastParser,
              nestId: nest.id,
              ...askedBy(request),
              idMap: await idMaps.get(nest),
              tableColumnPadding: await readWebTableColumnPadding(homePath),
            };
            if (newPages === undefined) {
              const answer = await moveBlocksToPage(
                nest.rootPath,
                { ...leaving, target: to },
                options,
              );
              return { answer, label: counts.label(nest.id) };
            }
            const answer = await moveBlocksToFolder(
              nest.rootPath,
              { ...leaving, folder: to, newPages },
              { ...options, naming: await readPageNaming(homePath) },
            );
            // Refresh the ID map on the next lookup so the app can open new pages before the
            // watcher reports them.
            idMaps.forget(nest.id);
            return { answer, label: counts.label(nest.id) };
          },
          [],
        );
        return reply
          .code(ANSWER_STATUS[answer.status])
          .header(MOVE_COUNT_HEADER, label)
          .send(answer);
      }),
  );
}

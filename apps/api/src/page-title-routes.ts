import { renamePage } from "@nido/core";
import type { PageTitleAnswer, PageTitleBody } from "@nido/core/content-contract";
import type { FastifyInstance } from "fastify";
import type { KeptIdMaps } from "./kept-id-maps.js";
import { NestQueue } from "./nest-queue.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { readPageNaming } from "./web-settings.js";

const pageTitleSchema = {
  type: "object",
  additionalProperties: false,
  required: ["path", "title"],
  properties: {
    path: { type: "string", minLength: 1 },
    title: { type: "string" },
  },
} as const;

/**
 * `POST /v1/nests/:nestId/items/title` calls `renamePage` and returns the current path, whether the
 * folder moved, and the ID for undoing both changes. Pass Core's error code and message back to the
 * client.
 */
export async function registerPageTitleRoutes(
  app: FastifyInstance,
  options: {
    homePath: string;
    idMaps: Pick<KeptIdMaps, "forget">;
    moves?: NestQueue;
    /** Core's rename. Tests pass one they can hold. */
    rename?: typeof renamePage;
  },
): Promise<void> {
  const { moves = new NestQueue(), rename = renamePage } = options;
  app.post<{ Params: NestParams; Body: PageTitleBody }>(
    "/v1/nests/:nestId/items/title",
    { schema: { params: nestParamsSchema, body: pageTitleSchema } },
    async (request, reply) =>
      withRegisteredNest(options.homePath, request.params.nestId, reply, async (nest) => {
        const naming = await readPageNaming(options.homePath);
        // Queue the title save even when a move is already running in this Nest.
        const result = await moves
          .run(
            nest.id,
            () =>
              rename(nest.rootPath, request.body.path, request.body.title, {
                authority: "local-api",
                naming,
              }),
            [request.body.path],
          )
          .finally(() => {
            // Even an interrupted rename can move the folder. Clear the Nest's cached ID map so the
            // next lookup checks the current path.
            options.idMaps.forget(nest.id);
          });
        const answer: PageTitleAnswer = {
          path: result.path,
          moved: result.moved,
          changeId: result.changeId,
        };
        return reply.send(answer);
      }),
  );
}

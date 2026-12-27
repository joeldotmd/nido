import { listNestSummaries } from "@nido/core";
import type { FastifyInstance } from "fastify";
import { nestNotFound, nestParamsSchema, type NestParams } from "./registered-nest.js";
import { routeAction } from "./route-actions.js";

type NestRoutesOptions = {
  homePath: string;
};

/**
 * `GET /v1/nests` and `GET /v1/nests/:nestId`: the registered Nests with their names, icons and
 * purposes. A Nest whose `nest.json` can't be read is listed by its slug, as `invalid`.
 */
export async function registerNestRoutes(
  app: FastifyInstance,
  options: NestRoutesOptions,
): Promise<void> {
  app.get("/v1/nests", routeAction("content.read"), async () => ({
    nests: await listNestSummaries(options.homePath),
  }));

  app.get<{ Params: NestParams }>(
    "/v1/nests/:nestId",
    { ...routeAction("content.read"), schema: { params: nestParamsSchema } },
    async (request, reply) => {
      const nests = await listNestSummaries(options.homePath);
      return nests.find((nest) => nest.id === request.params.nestId) ?? nestNotFound(reply);
    },
  );
}

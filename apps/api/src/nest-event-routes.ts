import type { FastifyInstance } from "fastify";
import type { NestChangeHub } from "./nest-change-hub.js";
import { nestParamsSchema, withRegisteredNest, type NestParams } from "./registered-nest.js";
import { routeAction } from "./route-actions.js";

type NestEventRoutesOptions = {
  homePath: string;
  hub: NestChangeHub;
};

/**
 * `GET /v1/nests/:nestId/events`: the Nest's changes on disk as `change` events. A browser that
 * reconnects resumes after its `Last-Event-ID`, or gets a `reset` when changes may have been missed.
 * Without `Last-Event-ID`, the stream sends `start` with the latest position for this Nest.
 */
export async function registerNestEventRoutes(
  app: FastifyInstance,
  options: NestEventRoutesOptions,
): Promise<void> {
  const { homePath, hub } = options;

  app.get<{ Params: NestParams }>(
    "/v1/nests/:nestId/events",
    { ...routeAction("content.read"), schema: { params: nestParamsSchema } },
    async (request, reply) =>
      withRegisteredNest(homePath, request.params.nestId, reply, (nest) => {
        const lastEventId = request.headers["last-event-id"];
        return hub.subscribe(
          nest,
          reply,
          typeof lastEventId === "string" ? lastEventId : undefined,
        );
      }),
  );
}

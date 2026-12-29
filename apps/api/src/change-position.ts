import type { FastifyInstance, FastifyRequest } from "fastify";

/** The response header that records the change counter at the start of a read. */
export const CHANGE_POSITION_HEADER = "nido-change-position";

/**
 * Include a route only if the Nest watcher reports every change that can affect its response.
 * Otherwise, the Web app could keep stale data when live updates start.
 */
const FOLLOWED_READS: ReadonlySet<string | undefined> = new Set([
  "/v1/items/:id",
  "/v1/nests/:nestId/items",
  "/v1/nests/:nestId/items/audio-details",
  "/v1/nests/:nestId/items/by-path",
  "/v1/nests/:nestId/items/captions",
  "/v1/nests/:nestId/items/collection",
  "/v1/nests/:nestId/items/document",
  "/v1/nests/:nestId/items/fields",
  "/v1/nests/:nestId/items/search",
  "/v1/nests/:nestId/items/text",
  "/v1/nests/:nestId/pages",
  "/v1/nests/:nestId/projects",
  "/v1/nests/:nestId/trash",
]);

/**
 * Save the counter when the request arrives and send it with the response. The counter can advance
 * during the read even if the response misses that change.
 */
export function stampChangePosition(app: FastifyInstance, position: () => string): void {
  const began = new WeakMap<FastifyRequest, string>();
  app.addHook("onRequest", async (request) => {
    if (request.method === "GET" && FOLLOWED_READS.has(request.routeOptions.url)) {
      began.set(request, position());
    }
  });
  app.addHook("onSend", async (request, reply, payload) => {
    const at = began.get(request);
    if (at !== undefined) reply.header(CHANGE_POSITION_HEADER, at);
    return payload;
  });
}

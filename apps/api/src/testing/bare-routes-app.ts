import Fastify, { type FastifyInstance } from "fastify";

/** Supply a program sender for route tests that run without the sign-in guard. */
export function createBareRoutesApp(): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorateRequest("sender", null);
  app.addHook("onRequest", async (request) => {
    request.sender = { kind: "nido-program" };
  });
  return app;
}

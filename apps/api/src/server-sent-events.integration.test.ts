import { afterEach, expect, test } from "bun:test";
import Fastify, { type FastifyInstance } from "fastify";
import { openServerSentEvents } from "./server-sent-events.js";
import { listenLocally } from "./testing/event-stream.js";

let app: FastifyInstance;

afterEach(async () => {
  await app.close();
});

test("a stream opened after the browser left is closed at once", async () => {
  const entered = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  app = Fastify();
  app.get("/events", async (_request, reply) => {
    entered.resolve();
    // Waits for the browser to leave, as a slow setup would.
    await new Promise((resolve) => reply.raw.once("close", resolve));
    openServerSentEvents(reply).onClose(closed.resolve);
  });
  const base = await listenLocally(app);

  const leaving = new AbortController();
  const request = fetch(`${base}/events`, { signal: leaving.signal }).catch(() => undefined);
  await entered.promise;
  leaving.abort();
  await request;
  await closed.promise;
});

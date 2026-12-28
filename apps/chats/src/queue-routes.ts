import { ConversationIdSchema, KeySchema, SendNowBodySchema } from "@nido/chats/contract";
import type { ChatThreads } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checked } from "./checked.js";

const ParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  id: ConversationIdSchema,
  key: KeySchema,
});

export function registerQueueRoutes(app: FastifyInstance, threads: ChatThreads): void {
  const path = "/v1/nests/:nestId/chats/threads/:id/queue/:key";

  app.get(path, async (request) => {
    const { nestId, id, key } = checked(ParamsSchema, request.params);
    return threads.waitingMessage(nestId, id, key);
  });

  app.delete(path, async (request) => {
    const { nestId, id, key } = checked(ParamsSchema, request.params);
    return threads.takeBack(nestId, id, key);
  });

  app.post(`${path}/send-now`, async (request) => {
    const { nestId, id, key } = checked(ParamsSchema, request.params);
    return threads.sendNow(nestId, id, key, checked(SendNowBodySchema, request.body));
  });
}

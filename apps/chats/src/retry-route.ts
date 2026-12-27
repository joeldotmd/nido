import { ConversationIdSchema, RetryTurnBodySchema, TurnIdSchema } from "@nido/chats/contract";
import type { ChatThreads } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checked } from "./checked.js";

const ParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  id: ConversationIdSchema,
  turnId: TurnIdSchema,
});

export function registerRetryRoute(app: FastifyInstance, threads: ChatThreads): void {
  app.post("/v1/nests/:nestId/chats/threads/:id/turns/:turnId/retry", async (request) => {
    const { nestId, id, turnId } = checked(ParamsSchema, request.params);
    return threads.retry(nestId, id, turnId, checked(RetryTurnBodySchema, request.body));
  });
}

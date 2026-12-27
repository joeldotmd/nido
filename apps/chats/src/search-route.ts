import { ChatSearchQuerySchema, ConversationIdSchema } from "@nido/chats/contract";
import type { ChatThreads } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checked } from "./checked.js";

const ParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  id: ConversationIdSchema,
});

export function registerSearchRoute(app: FastifyInstance, threads: ChatThreads): void {
  app.get("/v1/nests/:nestId/chats/threads/:id/search", async (request) => {
    const { nestId, id } = checked(ParamsSchema, request.params);
    return threads.search(nestId, id, checked(ChatSearchQuerySchema, request.query));
  });
}

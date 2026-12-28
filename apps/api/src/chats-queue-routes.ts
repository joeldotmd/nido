import { ConversationIdSchema, KeySchema, WaitingMessageAnswerSchema } from "@nido/chats/contract";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checked, type PassToChats } from "./chats-routes.js";
import type { ChatsServiceClient } from "./chats-service-client.js";
import { routeAction } from "./route-actions.js";

const ParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  id: ConversationIdSchema,
  key: KeySchema,
});

export function registerChatsQueueRoutes(
  app: FastifyInstance,
  chats: ChatsServiceClient,
  pass: PassToChats,
): void {
  for (const method of ["GET", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/nests/:nestId/chats/threads/:id/queue/:key",
      ...routeAction(method === "GET" ? "chats.read" : "chats.change"),
      handler: async (request, reply) => {
        const params = checked(ParamsSchema, request.params, reply);
        if (!params) return reply;
        const { nestId, id, key } = params;
        const path = `/v1/nests/${encodeURIComponent(nestId)}/chats/threads/${encodeURIComponent(id)}/queue/${encodeURIComponent(key)}`;
        return pass(reply, nestId, () => chats.send(method, path), WaitingMessageAnswerSchema);
      },
    });
  }
}

import {
  ConversationIdSchema,
  KeySchema,
  SendNowBodySchema,
  StopAnswerSchema,
  WaitingMessageAnswerSchema,
} from "@nido/chats/contract";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checked, type PassToChats } from "./chats-routes.js";
import type { ChatsServiceClient } from "./chats-service-client.js";

const ParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  id: ConversationIdSchema,
  key: KeySchema,
});

const messagePath = ({ nestId, id, key }: z.infer<typeof ParamsSchema>) =>
  `/v1/nests/${encodeURIComponent(nestId)}/chats/threads/${encodeURIComponent(id)}/queue/${encodeURIComponent(key)}`;

export function registerChatsQueueRoutes(
  app: FastifyInstance,
  chats: ChatsServiceClient,
  pass: PassToChats,
): void {
  for (const method of ["GET", "DELETE"] as const) {
    app.route({
      method,
      url: "/v1/nests/:nestId/chats/threads/:id/queue/:key",
      handler: async (request, reply) => {
        const params = checked(ParamsSchema, request.params, reply);
        if (!params) return reply;
        const path = messagePath(params);
        return pass(
          reply,
          params.nestId,
          () => chats.send(method, path),
          WaitingMessageAnswerSchema,
        );
      },
    });
  }

  app.post("/v1/nests/:nestId/chats/threads/:id/queue/:key/send-now", async (request, reply) => {
    const params = checked(ParamsSchema, request.params, reply);
    const body = params && checked(SendNowBodySchema, request.body, reply);
    if (!params || !body) return reply;
    const path = `${messagePath(params)}/send-now`;
    return pass(reply, params.nestId, () => chats.send("POST", path, body), StopAnswerSchema);
  });
}

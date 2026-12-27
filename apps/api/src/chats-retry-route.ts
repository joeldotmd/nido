import {
  ConversationIdSchema,
  RetryTurnBodySchema,
  SendMessageAnswerSchema,
  TurnIdSchema,
} from "@nido/chats/contract";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { routeAction } from "./route-actions.js";
import { checked, type PassToChats } from "./chats-routes.js";
import type { ChatsServiceClient } from "./chats-service-client.js";

const ParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  id: ConversationIdSchema,
  turnId: TurnIdSchema,
});

export function registerChatsRetryRoute(
  app: FastifyInstance,
  chats: ChatsServiceClient,
  pass: PassToChats,
): void {
  app.post(
    "/v1/nests/:nestId/chats/threads/:id/turns/:turnId/retry",
    routeAction("chats.change"),
    async (request, reply) => {
      const params = checked(ParamsSchema, request.params, reply);
      const body = params && checked(RetryTurnBodySchema, request.body, reply);
      if (!params || !body) return reply;
      const { nestId, id, turnId } = params;
      const path = `/v1/nests/${encodeURIComponent(nestId)}/chats/threads/${encodeURIComponent(id)}/turns/${encodeURIComponent(turnId)}/retry`;
      return pass(reply, nestId, () => chats.send("POST", path, body), SendMessageAnswerSchema);
    },
  );
}

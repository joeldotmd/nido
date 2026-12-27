import {
  ChatSearchAnswerSchema,
  ChatSearchQuerySchema,
  ConversationIdSchema,
} from "@nido/chats/contract";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checked, type PassToChats } from "./chats-routes.js";
import type { ChatsServiceClient } from "./chats-service-client.js";
import { routeAction } from "./route-actions.js";

const ParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  id: ConversationIdSchema,
});

export function registerChatsSearchRoute(
  app: FastifyInstance,
  chats: ChatsServiceClient,
  pass: PassToChats,
): void {
  app.get(
    "/v1/nests/:nestId/chats/threads/:id/search",
    routeAction("chats.read"),
    async (request, reply) => {
      const params = checked(ParamsSchema, request.params, reply);
      const query = params && checked(ChatSearchQuerySchema, request.query, reply);
      if (!params || !query) return reply;
      const { nestId, id } = params;
      const search = new URLSearchParams({ q: query.q, after: String(query.after) });
      const path = `/v1/nests/${encodeURIComponent(nestId)}/chats/threads/${encodeURIComponent(id)}/search?${search}`;
      return pass(reply, nestId, () => chats.send("GET", path), ChatSearchAnswerSchema);
    },
  );
}

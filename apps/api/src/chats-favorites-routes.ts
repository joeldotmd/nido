import { ChangeFavoriteBodySchema, FavoritesAnswerSchema } from "@nido/chats/contract";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { z } from "zod";
import { checked } from "./chats-routes.js";
import type { ChatsServiceAnswer, ChatsServiceClient } from "./chats-service-client.js";

const path = "/v1/chats/favorites";

export function registerChatsFavoritesRoutes(
  app: FastifyInstance,
  chats: ChatsServiceClient,
  pass: (
    reply: FastifyReply,
    send: () => Promise<ChatsServiceAnswer>,
    schema: z.ZodType,
  ) => Promise<unknown>,
): void {
  app.get(path, async (_request, reply) =>
    pass(reply, () => chats.send("GET", path), FavoritesAnswerSchema),
  );

  app.put(path, async (request, reply) => {
    const body = checked(ChangeFavoriteBodySchema, request.body, reply);
    if (!body) return reply;
    return pass(reply, () => chats.send("PUT", path, body), FavoritesAnswerSchema);
  });
}

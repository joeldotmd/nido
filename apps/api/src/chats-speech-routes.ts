import {
  SpeechInstallBodySchema,
  SpeechAnswerSchema,
  SpeechModelIdSchema,
} from "@nido/chats/contract";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { checked } from "./chats-routes.js";
import type { ChatsServiceAnswer, ChatsServiceClient } from "./chats-service-client.js";

const ModelParamsSchema = z.strictObject({ modelId: SpeechModelIdSchema });

/** Forwards speech model requests to the Chats service. All chats in a Home share the models. */
export function registerChatsSpeechRoutes(
  app: FastifyInstance,
  chats: ChatsServiceClient,
  pass: (
    reply: FastifyReply,
    send: () => Promise<ChatsServiceAnswer>,
    schema: z.ZodType,
  ) => Promise<unknown>,
): void {
  const modelPath = "/v1/chats/speech/models/:modelId";
  const modelRoute = (modelId: string) => `/v1/chats/speech/models/${encodeURIComponent(modelId)}`;

  app.get("/v1/chats/speech", async (_request, reply) =>
    pass(reply, () => chats.send("GET", "/v1/chats/speech"), SpeechAnswerSchema),
  );

  app.post(`${modelPath}/install`, async (request, reply) => {
    const params = checked(ModelParamsSchema, request.params, reply);
    const body = params && checked(SpeechInstallBodySchema, request.body ?? {}, reply);
    if (!params || !body) return reply;
    const path = `${modelRoute(params.modelId)}/install`;
    return pass(reply, () => chats.send("POST", path, body), SpeechAnswerSchema);
  });

  app.delete(`${modelPath}/install`, async (request, reply) => {
    const params = checked(ModelParamsSchema, request.params, reply);
    if (!params) return reply;
    const path = `${modelRoute(params.modelId)}/install`;
    return pass(reply, () => chats.send("DELETE", path), SpeechAnswerSchema);
  });

  app.delete(modelPath, async (request, reply) => {
    const params = checked(ModelParamsSchema, request.params, reply);
    if (!params) return reply;
    return pass(reply, () => chats.send("DELETE", modelRoute(params.modelId)), SpeechAnswerSchema);
  });
}

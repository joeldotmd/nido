import {
  ChatsLimits,
  DictatedTextSchema,
  DictationIdSchema,
  DictationStartedSchema,
  SpeechInstallBodySchema,
  SpeechAnswerSchema,
  SpeechModelIdSchema,
} from "@nido/chats/contract";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { byteBody } from "./chats-byte-body.js";
import { checked } from "./chats-routes.js";
import type { ChatsServiceAnswer, ChatsServiceClient } from "./chats-service-client.js";

const ModelParamsSchema = z.strictObject({ modelId: SpeechModelIdSchema });
const DictationParamsSchema = z.strictObject({ id: DictationIdSchema });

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

  app.post(`${modelPath}/use`, async (request, reply) => {
    const params = checked(ModelParamsSchema, request.params, reply);
    if (!params) return reply;
    const path = `${modelRoute(params.modelId)}/use`;
    return pass(reply, () => chats.send("POST", path), SpeechAnswerSchema);
  });

  app.delete(modelPath, async (request, reply) => {
    const params = checked(ModelParamsSchema, request.params, reply);
    if (!params) return reply;
    return pass(reply, () => chats.send("DELETE", modelRoute(params.modelId)), SpeechAnswerSchema);
  });

  const dictations = "/v1/chats/speech/dictations";

  app.post(dictations, async (_request, reply) =>
    pass(reply, () => chats.send("POST", dictations), DictationStartedSchema),
  );

  app.post(
    `${dictations}/:id/sound`,
    { bodyLimit: ChatsLimits.speechSoundBytes },
    async (request, reply) => {
      const params = checked(DictationParamsSchema, request.params, reply);
      const body = params && byteBody(request, reply, ChatsLimits.speechSoundBytes);
      if (!params || !body) return reply;
      const path = `${dictations}/${params.id}/sound`;
      return pass(reply, () => chats.sendBytes(path, body), DictatedTextSchema);
    },
  );

  app.post(`${dictations}/:id/finish`, async (request, reply) => {
    const params = checked(DictationParamsSchema, request.params, reply);
    if (!params) return reply;
    const path = `${dictations}/${params.id}/finish`;
    return pass(reply, () => chats.send("POST", path), DictatedTextSchema);
  });

  app.delete(`${dictations}/:id`, async (request, reply) => {
    const params = checked(DictationParamsSchema, request.params, reply);
    if (!params) return reply;
    return pass(
      reply,
      () => chats.send("DELETE", `${dictations}/${params.id}`),
      DictatedTextSchema,
    );
  });
}

import {
  AgentInstallBodySchema,
  SpeechModelIdSchema,
  type SpeechAnswer,
} from "@nido/chats/contract";
import type { SpeechInstalls } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { checked } from "./checked.js";

const ModelParamsSchema = z.strictObject({ modelId: SpeechModelIdSchema });

/** Clients follow install progress on `/v1/chats/agents/events`. */
export function registerSpeechRoutes(app: FastifyInstance, speech: SpeechInstalls): void {
  const modelPath = "/v1/chats/speech/models/:modelId";

  app.get("/v1/chats/speech", async (): Promise<SpeechAnswer> => speech.answer());

  app.post(`${modelPath}/install`, async (request): Promise<SpeechAnswer> => {
    const { modelId } = checked(ModelParamsSchema, request.params);
    const { fromScreen } = checked(AgentInstallBodySchema, request.body ?? {});
    await speech.install(modelId, fromScreen ? "screen" : "agent");
    return speech.answer();
  });

  app.delete(`${modelPath}/install`, async (request): Promise<SpeechAnswer> => {
    await speech.cancel(checked(ModelParamsSchema, request.params).modelId);
    return speech.answer();
  });

  app.delete(modelPath, async (request): Promise<SpeechAnswer> => {
    await speech.remove(checked(ModelParamsSchema, request.params).modelId);
    return speech.answer();
  });
}

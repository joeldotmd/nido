import {
  ChatsLimits,
  DictationIdSchema,
  SpeechInstallBodySchema,
  SpeechModelIdSchema,
  type DictatedText,
  type DictationStarted,
  type SpeechAnswer,
} from "@nido/chats/contract";
import { ChatsRequestError, type Dictations, type SpeechInstalls } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withByteBody } from "./byte-body.js";
import { checked } from "./checked.js";

const ModelParamsSchema = z.strictObject({ modelId: SpeechModelIdSchema });
const DictationParamsSchema = z.strictObject({ id: DictationIdSchema });

/** Clients follow install progress on `/v1/chats/agents/events`. */
export function registerSpeechRoutes(
  app: FastifyInstance,
  speech: SpeechInstalls,
  dictations: Dictations,
): void {
  const modelPath = "/v1/chats/speech/models/:modelId";

  app.get("/v1/chats/speech", async (): Promise<SpeechAnswer> => speech.answer());

  app.post(`${modelPath}/install`, async (request): Promise<SpeechAnswer> => {
    const { modelId } = checked(ModelParamsSchema, request.params);
    checked(SpeechInstallBodySchema, request.body ?? {});
    await speech.install(modelId);
    return speech.answer();
  });

  app.delete(`${modelPath}/install`, async (request): Promise<SpeechAnswer> => {
    await speech.cancel(checked(ModelParamsSchema, request.params).modelId);
    return speech.answer();
  });

  app.post(`${modelPath}/use`, async (request): Promise<SpeechAnswer> => {
    await speech.use(checked(ModelParamsSchema, request.params).modelId);
    return speech.answer();
  });

  app.delete(modelPath, async (request): Promise<SpeechAnswer> => {
    await speech.remove(checked(ModelParamsSchema, request.params).modelId);
    return speech.answer();
  });

  const dictationPath = "/v1/chats/speech/dictations/:id";

  app.post("/v1/chats/speech/dictations", async (): Promise<DictationStarted> => {
    return { id: await dictations.start() };
  });

  /** The octet stream contains 16 kHz mono PCM with signed 16-bit little-endian samples. */
  app.post(
    `${dictationPath}/sound`,
    { bodyLimit: ChatsLimits.speechSoundBytes },
    async (request): Promise<DictatedText> => {
      const { id } = checked(DictationParamsSchema, request.params);
      return withByteBody(request, ChatsLimits.speechSoundBytes, async ({ bytes, length }) => {
        if (length % 2 !== 0) {
          throw new ChatsRequestError("invalid-request", "Send 16-bit samples.");
        }
        const chunks: Uint8Array[] = [];
        for await (const chunk of bytes) chunks.push(chunk);
        return dictations.listen(id, Buffer.concat(chunks));
      });
    },
  );

  app.post(`${dictationPath}/finish`, async (request): Promise<DictatedText> => {
    const { id } = checked(DictationParamsSchema, request.params);
    return dictations.finish(id);
  });

  app.delete(dictationPath, async (request): Promise<DictatedText> => {
    await dictations.cancel(checked(DictationParamsSchema, request.params).id);
    return { text: "", tail: "" };
  });
}

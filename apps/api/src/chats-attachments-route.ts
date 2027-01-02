import {
  AttachmentSchema,
  AttachmentUploadQuerySchema,
  ChatsLimits,
  UploadParamsSchema,
  UploadRemovedSchema,
} from "@nido/chats/contract";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { byteBody } from "./chats-byte-body.js";
import { checked, type PassToChats } from "./chats-routes.js";
import type { ChatsServiceClient } from "./chats-service-client.js";

const ParamsSchema = z.strictObject({ nestId: z.string().min(1).max(200) });

export function registerChatsAttachmentsRoute(
  app: FastifyInstance,
  chats: ChatsServiceClient,
  pass: PassToChats,
): void {
  app.post("/v1/nests/:nestId/chats/attachments", async (request, reply) => {
    const params = checked(ParamsSchema, request.params, reply);
    const query = params && checked(AttachmentUploadQuerySchema, request.query, reply);
    if (!params || !query) return reply;
    const body = byteBody(request, reply, ChatsLimits.attachmentBytes);
    if (!body) return reply;
    const search = new URLSearchParams({ name: query.name });
    const path = `/v1/nests/${encodeURIComponent(params.nestId)}/chats/attachments?${search}`;
    return pass(reply, params.nestId, () => chats.sendBytes(path, body), AttachmentSchema);
  });

  app.delete("/v1/nests/:nestId/chats/attachments/:uploadId", async (request, reply) => {
    const params = checked(UploadParamsSchema, request.params, reply);
    if (!params) return reply;
    const { nestId, uploadId } = params;
    const path = `/v1/nests/${encodeURIComponent(nestId)}/chats/attachments/${uploadId}`;
    return pass(reply, nestId, () => chats.send("DELETE", path), UploadRemovedSchema);
  });
}

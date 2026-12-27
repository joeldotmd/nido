import { AttachmentUploadQuerySchema, ChatsLimits, type Attachment } from "@nido/chats/contract";
import type { Uploads } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { byteBody } from "./byte-body.js";
import { checked } from "./checked.js";

export function registerAttachmentsRoute(app: FastifyInstance, uploads: Uploads): void {
  app.post("/v1/nests/:nestId/chats/attachments", (request): Promise<Attachment> => {
    const { name } = checked(AttachmentUploadQuerySchema, request.query);
    return uploads.add(name, byteBody(request, ChatsLimits.attachmentBytes));
  });
}

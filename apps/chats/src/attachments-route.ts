import {
  AttachmentUploadQuerySchema,
  ChatsLimits,
  UploadParamsSchema,
  type Attachment,
  type UploadRemoved,
} from "@nido/chats/contract";
import type { Uploads } from "@nido/chats/server";
import type { FastifyInstance } from "fastify";
import { withByteBody } from "./byte-body.js";
import { checked } from "./checked.js";

export function registerAttachmentsRoute(app: FastifyInstance, uploads: Uploads): void {
  app.post("/v1/nests/:nestId/chats/attachments", (request): Promise<Attachment> => {
    const { name } = checked(AttachmentUploadQuerySchema, request.query);
    return withByteBody(request, ChatsLimits.attachmentBytes, (body) => uploads.add(name, body));
  });

  app.delete(
    "/v1/nests/:nestId/chats/attachments/:uploadId",
    async (request): Promise<UploadRemoved> => {
      const { uploadId } = checked(UploadParamsSchema, request.params);
      return { removed: await uploads.discard(uploadId) };
    },
  );
}

import { z } from "zod";
import { CountSchema, PathSchema } from "./basics";
import { ChatsLimits } from "./limits";

export const AttachmentKindSchema = z.enum(["png", "jpeg", "gif", "webp", "pdf", "file"]);
export type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

const FileNameSchema = z
  .string()
  .min(1)
  .max(ChatsLimits.fileNameChars)
  .refine((name) => name !== "." && name !== "..");

/** Width and height after rotation, in pixels for pictures and points for PDF pages. */
export const DimensionsSchema = z.strictObject({
  width: z.int().min(1).max(ChatsLimits.dimension),
  height: z.int().min(1).max(ChatsLimits.dimension),
});
export type Dimensions = z.infer<typeof DimensionsSchema>;

/** Metadata for a completed upload. The ID locates the file even if several uploads share a name. */
export const AttachmentSchema = z.strictObject({
  id: z.uuid(),
  name: FileNameSchema,
  kind: AttachmentKindSchema,
  size: CountSchema.max(ChatsLimits.attachmentBytes),
  /** The size of a picture or a PDF's first page. Omitted if unknown. */
  dimensions: DimensionsSchema.optional(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

/** Upload IDs in the order the message shows the files. */
export const MessageUploadsSchema = z
  .array(AttachmentSchema.shape.id)
  .min(1)
  .max(ChatsLimits.messageFiles)
  .refine((ids) => new Set(ids).size === ids.length, "A file appears more than once.");

/** The browser supplies first-page dimensions because the server doesn't parse PDFs. */
export const PageSizesSchema = z
  .array(DimensionsSchema.extend({ id: AttachmentSchema.shape.id }))
  .max(ChatsLimits.messageFiles);
export type PageSizes = z.infer<typeof PageSizesSchema>;

/** A file in a sent message. */
export const MessageFileSchema = AttachmentSchema.omit({ id: true }).extend({
  /** Path relative to the Nest root, or null if the file couldn't be saved. */
  path: PathSchema.nullable(),
});
export type MessageFile = z.infer<typeof MessageFileSchema>;

/** The name is for display. Discard folder names from both Windows and Unix paths. */
export const AttachmentUploadQuerySchema = z.strictObject({
  name: z
    .string()
    .max(ChatsLimits.pathChars)
    .transform((name) => (name.split(/[\\/]/).at(-1) ?? "").replace(/\p{Cc}/gu, "").trim())
    .pipe(FileNameSchema),
});

export const attachmentKindBytes = 12;

/** A matching signature suggests a format without validating the rest of the file. */
export function attachmentKind(start: Uint8Array): AttachmentKind {
  const text = String.fromCharCode(...start.subarray(0, attachmentKindBytes));
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (text.startsWith("\xff\xd8\xff")) return "jpeg";
  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "gif";
  if (text.startsWith("RIFF") && text.slice(8) === "WEBP") return "webp";
  if (text.startsWith("%PDF-")) return "pdf";
  return "file";
}

export const UploadParamsSchema = z.strictObject({
  nestId: z.string().min(1).max(200),
  uploadId: AttachmentSchema.shape.id,
});

/** `removed` is false if Chats keeps the upload, because a message has used it or removing it failed. */
export const UploadRemovedSchema = z.strictObject({ removed: z.boolean() });
export type UploadRemoved = z.infer<typeof UploadRemovedSchema>;

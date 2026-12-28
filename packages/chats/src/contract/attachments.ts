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

/** Metadata for a completed upload. The ID locates the file even if several uploads share a name. */
export const AttachmentSchema = z.strictObject({
  id: z.uuid(),
  name: FileNameSchema,
  kind: AttachmentKindSchema,
  size: CountSchema.max(ChatsLimits.attachmentBytes),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

/** Upload IDs in the order the message shows the files. */
export const MessageUploadsSchema = z
  .array(AttachmentSchema.shape.id)
  .min(1)
  .max(ChatsLimits.messageFiles)
  .refine((ids) => new Set(ids).size === ids.length, "A file appears more than once.");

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

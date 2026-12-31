import { previewImageAction, readAction, runAction } from "@nido/core";
import { z } from "zod";
import { absolutePath, PlaceError, type Place } from "./place.js";
import type { ToolImage } from "./tool.js";

export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const imageTooLarge =
  "the image exceeds the 4 MB limit. Tell the user the image is too large to view";
export const unreadableText =
  "the file contains a NUL byte or invalid UTF-8. Tell the user you can't read it as text";
const MAX_LINE_CHARACTERS = 2_000;
/** Allow up to four UTF-8 bytes per code point. */
export const MAX_LINE_BYTES = MAX_LINE_CHARACTERS * 4;

const LineNumberSchema = z.int().min(1);

export const LinesInputSchema = z.strictObject({
  path: z.string(),
  startLine: LineNumberSchema.optional(),
  endLine: LineNumberSchema.optional(),
});

export const TextFieldsSchema = z.object({
  content: z.string(),
  startLine: z.number(),
  endLine: z.number(),
  totalLines: z.number(),
  nextStartLine: z.number().optional(),
  /** Lines too long to return whole. */
  cutLines: z.array(z.number()).optional(),
});
export const ImageFieldsSchema = z.object({ mediaType: z.string(), size: z.number() });

export type FileRead =
  | { kind: "image"; path: string; fields: z.output<typeof ImageFieldsSchema>; image: ToolImage }
  | { kind: "text"; path: string; fields: z.output<typeof TextFieldsSchema>; bytes: number };

/** Keep UTF-16 surrogate pairs intact. */
function cutLine(line: string): string {
  const cut = line.slice(0, MAX_LINE_CHARACTERS);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** For a page folder, the result points to `page.md`. */
export async function readFileAt(
  place: Place,
  { startLine, endLine }: Pick<z.output<typeof LinesInputSchema>, "startLine" | "endLine">,
  maxBytes = MAX_FILE_BYTES,
): Promise<FileRead> {
  // Check each range separately so a reversed range fails only that file.
  if (endLine !== undefined && endLine < (startLine ?? 1)) {
    throw new PlaceError(
      "`endLine` comes before `startLine`. Set `endLine` to `startLine` or a later line",
    );
  }
  const { folder } = place;
  if (!place.isFolder && startLine === undefined && endLine === undefined) {
    const read = await runAction(
      previewImageAction,
      { path: place.path, maxBytes: MAX_IMAGE_BYTES },
      { folder },
    );
    if (read.kind === "too-large") throw new PlaceError(imageTooLarge);
    if (read.kind === "image") {
      const { path, mediaType, size, data } = read;
      return { kind: "image", path, fields: { mediaType, size }, image: { mediaType, data } };
    }
  }

  const lines = await runAction(
    readAction,
    { path: place.path, startLine, endLine, maxBytes, maxLineBytes: MAX_LINE_BYTES },
    { folder },
  );
  if (lines.kind !== "text") throw new PlaceError(unreadableText);
  const cutLines = new Set(lines.cutLines);
  const content = lines.text
    .split(/(?<=\n)/)
    .map((whole, index) => {
      const ending = /\r?\n$/.exec(whole)?.[0] ?? "";
      const line = whole.slice(0, whole.length - ending.length);
      if (line.length <= MAX_LINE_CHARACTERS) return whole;
      cutLines.add(lines.startLine + index);
      return cutLine(line) + ending;
    })
    .join("");
  const fields: z.output<typeof TextFieldsSchema> = {
    content,
    startLine: lines.startLine,
    endLine: lines.endLine,
    totalLines: lines.totalLines,
  };
  if (lines.nextStartLine !== null) fields.nextStartLine = lines.nextStartLine;
  if (cutLines.size > 0) fields.cutLines = [...cutLines].sort((a, b) => a - b);
  return { kind: "text", path: lines.path, fields, bytes: Buffer.byteLength(content) };
}

export function readPath(place: Place, requested: string, read: FileRead): string {
  return place.isFolder ? absolutePath(place, read.path) : requested;
}

import { previewImageAction, readLines, runAction } from "@nido/core";
import { z } from "zod";
import { absolutePath, PlaceError, type Place } from "./place.js";
import type { ToolImage } from "./tool.js";

export const MAX_FILE_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_LINE_CHARACTERS = 2_000;
/** Core counts bytes, and a character takes at most four. */
export const MAX_LINE_BYTES = MAX_LINE_CHARACTERS * 4;

const LineNumberSchema = z.int().min(1);

export const LinesInputSchema = z
  .strictObject({
    path: z.string(),
    startLine: LineNumberSchema.optional(),
    endLine: LineNumberSchema.optional(),
  })
  .refine(({ startLine = 1, endLine = startLine }) => endLine >= startLine, {
    path: ["endLine"],
    error: "Enter a line number greater than or equal to `startLine`.",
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

/** Never splits a character that takes two UTF-16 units, such as an emoji. */
function cutLine(line: string): string {
  const cut = line.slice(0, MAX_LINE_CHARACTERS);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** A folder's `path` in the answer is its `page.md`. */
export async function readFileAt(
  place: Place,
  { startLine, endLine }: Pick<z.output<typeof LinesInputSchema>, "startLine" | "endLine">,
  maxBytes = MAX_FILE_BYTES,
): Promise<FileRead> {
  const { folder } = place;
  if (!place.isFolder && startLine === undefined && endLine === undefined) {
    const read = await runAction(
      previewImageAction,
      { path: place.path, maxBytes: MAX_IMAGE_BYTES },
      { folder },
    );
    if (read.kind === "too-large") throw new PlaceError("the image is larger than 4 MB");
    if (read.kind === "image") {
      const { path, mediaType, size, data } = read;
      return { kind: "image", path, fields: { mediaType, size }, image: { mediaType, data } };
    }
  }

  const lines = await readLines(folder, place.path, {
    startLine,
    endLine,
    maxBytes,
    maxLineBytes: MAX_LINE_BYTES,
  });
  if (lines.kind === "binary") throw new PlaceError("it isn't a text file");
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

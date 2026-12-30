import { z } from "zod";
import {
  ImageFieldsSchema,
  LinesInputSchema,
  MAX_FILE_BYTES,
  MAX_LINE_BYTES,
  readFileAt,
  readPath,
  TextFieldsSchema,
} from "./file-read.js";
import { PageSchema, pageAt } from "./page-details.js";
import { errorReason, PlaceError, placeAt } from "./place.js";
import { defineTool, type ToolImage } from "./tool.js";

const MAX_FILES = 20;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_IMAGES_BYTES = 8 * 1024 * 1024;

const FileSchema = z.object({
  path: z.string(),
  ...TextFieldsSchema.partial().shape,
  ...ImageFieldsSchema.partial().shape,
  page: PageSchema.optional(),
  error: z.string().optional(),
});
type File = z.output<typeof FileSchema>;

function numbered(content: string, startLine: number): string {
  if (content === "") return "";
  return content
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((line, index) => `${startLine + index}\t${line}`)
    .join("\n");
}

export const readFilesTool = defineTool({
  name: "read_files",
  description:
    "Read up to 20 files in one call, each whole or from startLine to endLine. Text comes back with line numbers. If a file can't be read, its entry says why and the others still come back.",
  input: z.strictObject({ files: z.array(LinesInputSchema).min(1).max(MAX_FILES) }),
  output: z.object({
    files: z.array(FileSchema),
    summary: z.object({ requested: z.number(), ok: z.number(), failed: z.number() }),
  }),
  run: async ({ files: requested }) => {
    const files: File[] = [];
    const images: ToolImage[] = [];
    let textBytes = 0;
    let imageBytes = 0;
    // Each read depends on how many bytes the previous files used.
    for (const { path, ...lines } of requested) {
      try {
        const place = await placeAt(path);
        const left = MAX_TEXT_BYTES - textBytes;
        const read = await readFileAt(
          place,
          lines,
          Math.min(MAX_FILE_BYTES, Math.max(left, MAX_LINE_BYTES)),
        );
        const file: File = { path: readPath(place, path, read), ...read.fields };
        if (read.kind === "image") {
          if (imageBytes + read.fields.size > MAX_IMAGES_BYTES) {
            throw new PlaceError(
              "this image would exceed the 8 MB image limit for this call. Read it separately",
            );
          }
          imageBytes += read.fields.size;
          images.push(read.image);
        } else {
          if (read.bytes > left) {
            throw new PlaceError(
              "this file would exceed the 1 MB text limit for this call. Read it separately",
            );
          }
          textBytes += read.bytes;
          file.content = numbered(read.fields.content, read.fields.startLine);
          const page = await pageAt(place, read.path);
          if (page) file.page = page;
        }
        files.push(file);
      } catch (error) {
        files.push({ path, error: errorReason(error) });
      }
    }
    const failed = files.filter(({ error }) => error !== undefined).length;
    const summary = { requested: files.length, ok: files.length - failed, failed };
    return { answer: { files, summary }, images };
  },
});

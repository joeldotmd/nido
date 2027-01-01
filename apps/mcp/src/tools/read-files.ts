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
import { toolError, PlaceError, placeAt } from "./place.js";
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
    "When you need several files, read up to 20 in one call. Give each file's absolute path and optionally its `startLine` and `endLine`. The tool numbers the lines of text and reports errors separately for each file.",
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
              "this image would put the total over 8 MB of images. Read it separately with `read_file`",
            );
          }
          imageBytes += read.fields.size;
          images.push(read.image);
        } else {
          if (read.bytes > left) {
            throw new PlaceError(
              "this file would put the total over 1 MB of text. Read it separately with `read_file`",
            );
          }
          textBytes += read.bytes;
          file.content = numbered(read.fields.content, read.fields.startLine);
          const page = await pageAt(place, read.path);
          if (page) file.page = page;
        }
        files.push(file);
      } catch (error) {
        files.push({ path, error: toolError(`read \`${path}\``, error).message });
      }
    }
    const failed = files.filter(({ error }) => error !== undefined).length;
    const summary = { requested: files.length, ok: files.length - failed, failed };
    return { answer: { files, summary }, images };
  },
});

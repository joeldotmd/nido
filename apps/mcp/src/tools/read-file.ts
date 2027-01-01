import { z } from "zod";
import {
  ImageFieldsSchema,
  LinesInputSchema,
  readFileAt,
  readPath,
  TextFieldsSchema,
} from "./file-read.js";
import { PageWithChildrenSchema, pageWithChildrenAt } from "./page-details.js";
import { toolError, placeAt } from "./place.js";
import { defineTool } from "./tool.js";

const OutputSchema = z.object({
  path: z.string(),
  ...TextFieldsSchema.partial().shape,
  ...ImageFieldsSchema.partial().shape,
  page: PageWithChildrenSchema.optional(),
});

export const readFileTool = defineTool({
  name: "read_file",
  description:
    "Read a file by its absolute path. Use `startLine` and `endLine` to select lines, starting at 1. Leave out both to view an image. For a Nest page, you can give the folder or its `page.md` path. The result includes the page kind, title, and ID if available. When the read starts at line 1, `page.children` lists up to 100 child pages. If the page has more than 100 children, `page.childrenTruncated` is true. Use `list_directory` on the page folder to list the child pages. When `startLine` is greater than 1, the result leaves out `page.children`.",
  input: LinesInputSchema,
  output: OutputSchema,
  run: async ({ path, startLine, endLine }) => {
    try {
      const place = await placeAt(path);
      const read = await readFileAt(place, { startLine, endLine });
      const answer: z.output<typeof OutputSchema> = {
        path: readPath(place, path, read),
        ...read.fields,
      };
      if (read.kind === "image") return { answer, images: [read.image] };
      const page = await pageWithChildrenAt(place, read.path, startLine);
      if (page) answer.page = page;
      return { answer };
    } catch (error) {
      throw toolError(`read \`${path}\``, error);
    }
  },
});

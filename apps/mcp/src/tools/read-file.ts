import { z } from "zod";
import {
  ImageFieldsSchema,
  LinesInputSchema,
  readFileAt,
  readPath,
  TextFieldsSchema,
} from "./file-read.js";
import { PageWithChildrenSchema, pageWithChildrenAt } from "./page-details.js";
import { errorReason, placeAt } from "./place.js";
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
    "Read one file by absolute path. For a long file, pass startLine and endLine to read it in parts. Images come back as pictures. In a Nest, a page also has its kind, title, ID and the pages inside it.",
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
      const page = await pageWithChildrenAt(place, read.path);
      if (page) answer.page = page;
      return { answer };
    } catch (error) {
      throw new Error(`Unable to read \`${path}\`: ${errorReason(error)}.`);
    }
  },
});

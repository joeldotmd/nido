import { join } from "node:path";
import { createFileAction, runAction } from "@nido/core";
import { z } from "zod";
import { changeError } from "./change-error.js";
import { afterChange, changeContext, placeOfNewItem } from "./change-place.js";
import { defineTool } from "./tool.js";

export const createFileTool = defineTool({
  name: "create_file",
  description:
    "Create a text file at `path` in a Nest or repository, with optional `text`. It never replaces an existing file. To create a page in a Nest, use `create_page`.",
  input: z.strictObject({ path: z.string(), text: createFileAction.input.shape.text }),
  output: z.object({ path: z.string() }),
  changes: { action: createFileAction.facts, operation: "create", itemName: ({ path }) => path },
  run: async ({ path, text }, context) => {
    try {
      const { place, folder, name } = await placeOfNewItem(path, context);
      const created = await runAction(
        createFileAction,
        { folder, name, text },
        await changeContext(place, context),
      );
      await afterChange(place, context);
      return { answer: { path: join(place.root, created.path) } };
    } catch (error) {
      throw changeError({ operation: "create", item: "file", name: path }, error);
    }
  },
});

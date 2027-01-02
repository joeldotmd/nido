import { join } from "node:path";
import { createFolderAction, runAction } from "@nido/core";
import { z } from "zod";
import { changeError } from "./change-error.js";
import { afterChange, changeContext, placeOfNewItem } from "./change-place.js";
import { defineTool } from "./tool.js";

export const createFolderTool = defineTool({
  name: "create_folder",
  description: "Create a folder at `path` in a Nest or repository.",
  input: z.strictObject({ path: z.string() }),
  output: z.object({ path: z.string() }),
  changes: { action: createFolderAction.facts, operation: "create", itemName: ({ path }) => path },
  run: async ({ path }, context) => {
    try {
      const { place, folder, name } = await placeOfNewItem(path, context);
      const created = await runAction(
        createFolderAction,
        { folder, name },
        await changeContext(place, context),
      );
      await afterChange(place, context);
      return { answer: { path: join(place.root, created.path) } };
    } catch (error) {
      throw changeError({ operation: "create", item: "folder", name: path }, error);
    }
  },
});

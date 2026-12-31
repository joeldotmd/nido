import { fileErrorCode, rootsAction, runAction } from "@nido/core";
import { z } from "zod";
import { toolError } from "./place.js";
import { defineTool } from "./tool.js";

export const listRootsTool = defineTool({
  name: "list_roots",
  description:
    "List the user's Nests, code repositories, and worktrees. Use their absolute paths to locate files and folders.",
  input: z.strictObject({}),
  output: rootsAction.output,
  run: async (input, { folder, findHome }) => {
    try {
      const homePath = (await findHome()) ?? undefined;
      return { answer: await runAction(rootsAction, input, { folder, homePath }) };
    } catch (error) {
      // Core's errors about the Home already say how to fix it.
      throw fileErrorCode(error) === undefined ? error : toolError("list the roots", error);
    }
  },
});

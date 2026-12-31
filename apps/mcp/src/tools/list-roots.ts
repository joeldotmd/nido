import { fileErrorCode, HomeLocatorReadError, rootsAction, runAction } from "@nido/core";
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
      if (fileErrorCode(error) === undefined && !(error instanceof HomeLocatorReadError))
        throw error;
      const path = error instanceof Error && "path" in error ? error.path : undefined;
      throw toolError(
        typeof path === "string" ? `list the roots at \`${path}\`` : "list the roots",
        error,
      );
    }
  },
});

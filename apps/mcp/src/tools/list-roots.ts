import { rootsAction, runAction } from "@nido/core";
import { z } from "zod";
import { defineTool } from "./tool.js";

export const listRootsTool = defineTool({
  name: "list_roots",
  description:
    "List the Nests, code repositories and worktrees you can read. Use a path from this list in the other tools.",
  input: z.strictObject({}),
  output: rootsAction.output,
  run: async (input, { folder, findHome }) => {
    const homePath = (await findHome()) ?? undefined;
    return { answer: await runAction(rootsAction, input, { folder, homePath }) };
  },
});

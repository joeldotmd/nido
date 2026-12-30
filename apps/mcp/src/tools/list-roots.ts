import { rootsAction, runAction } from "@nido/core";
import { z } from "zod";
import { defineTool } from "./tool.js";

export const listRootsTool = defineTool({
  name: "list_roots",
  description:
    "List the Nests, folders, code repositories and worktrees you can read. Pass a name from this list as root in the other tools.",
  input: z.strictObject({}),
  output: rootsAction.output,
  run: async (input, context) => ({ answer: await runAction(rootsAction, input, context) }),
});

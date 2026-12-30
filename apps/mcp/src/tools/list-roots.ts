import { rootsAction } from "@nido/core";
import { z } from "zod";
import { rootsIn } from "./roots.js";
import { defineTool } from "./tool.js";

export const listRootsTool = defineTool({
  name: "list_roots",
  description:
    "List the Nests, code repositories and worktrees you can read. Use a name from this list as root, or its path, in the other tools.",
  input: z.strictObject({}),
  output: rootsAction.output,
  run: async (_input, context) => ({ answer: { roots: await rootsIn(context) } }),
});

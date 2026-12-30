import { z } from "zod";
import { listRoots, type Root } from "../nests/roots.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";

export const rootsAction = defineAction(
  actionFacts("roots"),
  {
    input: z.strictObject({}),
    output: z.strictObject({
      roots: z.array(
        z.strictObject({
          name: z.string(),
          kind: z.enum(["nest", "repository", "worktree"]),
          path: z.string(),
        }) satisfies z.ZodType<Root>,
      ),
    }),
  },
  async (_input, { homePath, folder }: ActionContext) => ({
    roots: await listRoots(homePath ?? null, folder),
  }),
);

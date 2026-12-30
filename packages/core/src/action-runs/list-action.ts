import { posix, relative, sep } from "node:path";
import { z } from "zod";
import { listContentWithHidden } from "../content/traversal.js";
import type { ActionContext } from "./context.js";
import { ActionInputError, actionFacts, defineAction } from "./define-action.js";
import { DiscoveryEntrySchema, HiddenSchema, ItemTypesSchema } from "./entry-schemas.js";
import { nestLists } from "./nest-lists.js";

/** The page list uses paths relative to the Nest, but `list` starts at `folder`. */
async function pagesOnlyFilter(context: ActionContext): Promise<(path: string) => boolean> {
  const { folder, nestRoot } = context;
  if (nestRoot === undefined) {
    throw new ActionInputError("list", [
      { field: "pagesOnly", reason: "Run list in a Nest or omit pagesOnly." },
    ]);
  }
  const { pagesOnly } = await nestLists({ ...context, nestRoot }, true);
  const base = relative(nestRoot, folder).split(sep).join("/");
  return (path) => pagesOnly?.has(posix.join(base, path)) ?? false;
}

export const listAction = defineAction(
  actionFacts("list"),
  {
    input: z.strictObject({
      path: z.string(),
      types: ItemTypesSchema.optional(),
      pagesOnly: z.boolean().optional(),
    }),
    output: z.strictObject({
      entries: z.array(z.strictObject({ entry: DiscoveryEntrySchema, hidden: HiddenSchema })),
      hiddenCount: z.number(),
    }),
  },
  async ({ path, types, pagesOnly }, context: ActionContext) => {
    const { folder, hidden, sortOrder } = context;
    const only = pagesOnly ? await pagesOnlyFilter(context) : undefined;
    return listContentWithHidden(folder, path, { hidden, sortOrder, types }, only);
  },
);

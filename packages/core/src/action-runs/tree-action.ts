import { z } from "zod";
import { collectContentTree, streamContentTree } from "../content/traversal.js";
import type { ContentTreeEvent } from "../content/types.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import {
  ContentTraversalSummarySchema,
  ContentTreeNodeSchema,
  ItemTypesSchema,
} from "./entry-schemas.js";

// `tree` accepts whole numbers above 9007199254740991. `z.int()` rejects them.
const wholeNumber = z.number().multipleOf(1);

async function* tellEach(
  events: AsyncIterable<ContentTreeEvent>,
  tell: (event: ContentTreeEvent) => void,
): AsyncGenerator<ContentTreeEvent> {
  for await (const event of events) {
    tell(event);
    yield event;
  }
}

export const treeAction = defineAction(
  actionFacts("tree"),
  {
    input: z.strictObject({
      path: z.string(),
      depth: wholeNumber.min(0).optional(),
      maxEntries: wholeNumber.min(1).optional(),
      /** Includes `.nido`, `.git`, and their contents. */
      includeInternal: z.boolean().optional(),
      types: ItemTypesSchema.optional(),
    }),
    output: z.strictObject({ tree: ContentTreeNodeSchema, summary: ContentTraversalSummarySchema }),
  },
  async ({ path, depth, maxEntries, includeInternal, types }, context: ActionContext) => {
    const events = streamContentTree(context.folder, path, {
      hidden: context.hidden,
      sortOrder: context.sortOrder,
      types,
      maxDepth: depth,
      maxEntries,
      includeSystem: includeInternal,
      includeRepositoryInternal: includeInternal,
    });
    const { onTreeEvent } = context;
    return collectContentTree(onTreeEvent ? tellEach(events, onTreeEvent) : events);
  },
);

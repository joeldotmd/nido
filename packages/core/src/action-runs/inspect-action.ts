import { z } from "zod";
import { inspectContent } from "../content/inspect.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";
import { DiscoveryEntrySchema } from "./entry-schemas.js";

export const inspectAction = defineAction(
  actionFacts("inspect"),
  { input: z.strictObject({ path: z.string() }), output: DiscoveryEntrySchema },
  async ({ path }, { folder }: ActionContext) => inspectContent(folder, path),
);

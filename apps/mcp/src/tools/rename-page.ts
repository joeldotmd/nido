import { join, posix } from "node:path";
import { findItemByPath, PageRenameError, renameAction } from "@nido/core";
import { z } from "zod";
import { startChange } from "../change-process.js";
import { ChangeFailedError } from "../change-work.js";
import { MAX_WAIT_MS, NestBusyError } from "../nest-turn.js";
import { changeContext, dropIdMaps, placeOfFile, requireAbsolute } from "./change-place.js";
import { pageDetails, PageSchema } from "./page-details.js";
import { PlaceError } from "./place.js";
import { renameError } from "./rename-error.js";
import { defineTool, senderOf, type ToolContext } from "./tool.js";

const InputSchema = z.strictObject({ path: z.string(), title: z.string() });

const OutputSchema = z.object({ path: z.string(), page: PageSchema, changeId: z.string() });

async function rename(
  { path: givenPath, title }: z.output<typeof InputSchema>,
  context: ToolContext,
): Promise<z.output<typeof OutputSchema>> {
  requireAbsolute(givenPath, "Nest");
  const { place } = await placeOfFile(givenPath, context);
  if (place.kind !== "nest")
    throw new PlaceError(
      "this tool can't rename pages in a repository. Tell the user what to rename and what to call it so they can do it themselves",
    );
  const { root } = place;
  // `path` can also be the page's own file. At the top of the Nest, that page has no folder.
  const folder = posix.dirname(place.path);
  const isPageFile = posix.basename(place.path).toLowerCase() === "page.md" && folder !== ".";
  const { naming } = await changeContext(place, context);
  const { signal, maxWaitMs = MAX_WAIT_MS } = context;
  const change = startChange(
    {
      action: "rename",
      nestRoot: root,
      startBy: Date.now() + maxWaitMs,
      input: { path: isPageFile ? folder : place.path, title },
      givenPath,
      naming,
      sender: senderOf(context),
    },
    renameAction.output,
    () => dropIdMaps([root], context),
  );
  // Wait for the result because callers can't look up a rename by ID.
  const end = await change.wait({ signal });
  if (end.kind === "busy") throw new NestBusyError(end.running);
  if (end.kind === "failed") throw new ChangeFailedError(end.message);
  if (end.kind !== "answer")
    throw new PageRenameError(
      "move-failed",
      "The server couldn't confirm whether the page was renamed.",
    );
  const { path, changeId } = end.answer;
  // The rename is done, so an answer without the page's details is better than an error.
  const page = await findItemByPath(root, path).then(pageDetails, () => null);
  return {
    path: join(root, path, "page.md"),
    page: page ?? { kind: "page", title: title.trim() },
    changeId,
  };
}

export const renamePageTool = defineTool({
  name: "rename_page",
  description:
    "Change a page's title. Its folder is renamed to match, and links are updated. Give the page's absolute `path` and its new `title`. This works for projects too. A taken folder name gets a number. If only the capitalization changes, only the title changes.",
  input: InputSchema,
  output: OutputSchema,
  changes: { action: renameAction.facts, operation: "rename", itemName: ({ path }) => path },
  run: async (input, context) => {
    try {
      return { answer: await rename(input, context) };
    } catch (error) {
      throw await renameError(input.path, error);
    }
  },
});

import { join } from "node:path";
import {
  FolderWithoutPageError,
  isMissingPathError,
  runAction,
  textReplaceAction,
} from "@nido/core";
import { z } from "zod";
import { changeError } from "./change-error.js";
import { afterChange, changeContext, placeOfFile } from "./change-place.js";
import { PlaceError } from "./place.js";
import { defineTool, type ToolContext } from "./tool.js";

type Replaced = z.output<typeof textReplaceAction.output>;
type Problem = Exclude<Replaced, { status: "replaced" }>;

const MAX_LINES = 3;

/** For a page folder, edit its `page.md`, as `read_file` reads it. */
async function fileAt(path: string, context: ToolContext) {
  const found = await placeOfFile(path, context);
  if (!found.isFolder) return { ...found, path };
  const pagePath = join(found.real, "page.md");
  const page = await placeOfFile(pagePath, context).catch((error: unknown) => {
    throw isMissingPathError(error) ? new FolderWithoutPageError(path) : error;
  });
  return { ...page, path: pagePath };
}

function linesOf(lines: readonly number[]): string {
  const shown = lines.slice(0, MAX_LINES).map(String);
  const [only = ""] = shown;
  if (shown.length === 1) return `more than once on line ${only}`;
  if (shown.length === 2) return `at lines ${shown.join(" and ")}`;
  return `at lines ${shown.slice(0, -1).join(", ")}, and ${shown.at(-1)}`;
}

function problemReason(problem: Problem, edits: number): string {
  switch (problem.status) {
    case "no-match":
      return "`oldText` wasn't found. Nothing was changed. Read the file and try again";
    case "several-matches":
      return `the \`oldText\` in edit ${problem.edit + 1} matches ${linesOf(problem.lines)}. Nothing was changed. Add more surrounding text to match only one, or set \`all\` to true to change them all`;
    case "too-large": {
      const edit = edits === 1 ? "this edit" : `edit ${problem.edit + 1}`;
      return `this file would be larger than ${problem.maxBytes / 1024 ** 2} MB after ${edit}. Nothing was changed. Tell the user what to change so they can do it themselves`;
    }
    case "page-id":
      return "the edit would change the page's ID. Nothing was changed. Leave out the part that changes the ID, then try again";
    case "changed-again":
      return "another program kept changing the file, so your edit wasn't saved. Read it and try again";
    case "read-only":
      return "this file is read-only. Nothing was changed. Ask the user to make it writable. When they tell you to continue, try again";
    case "not-permitted":
      return "permission denied. Nothing was changed. Tell the user which path couldn't be changed";
  }
}

export const editFileTool = defineTool({
  name: "edit_file",
  description:
    "Edit a text file in a Nest or repository by replacing exact text. Read the file first. Give 1 to 50 `edits`. They run in order, and if one fails, nothing is changed. Each `oldText` must match exactly once unless `all` is true. Leave out `oldText` to add `newText` on a new line at the end of the file.",
  input: textReplaceAction.input,
  output: z.object({ path: z.string(), replaced: z.number() }),
  changes: {
    action: textReplaceAction.facts,
    operation: ({ path }) => `edit \`${path}\``,
    destructive: true,
  },
  run: async ({ path, edits }, context) => {
    try {
      const file = await fileAt(path, context);
      const { place } = file;
      const outcome = await runAction(
        textReplaceAction,
        { path: place.path, edits },
        await changeContext(place, context),
      );
      if (outcome.status !== "replaced") throw new PlaceError(problemReason(outcome, edits.length));
      await afterChange(place, context);
      return { answer: { path: file.path, replaced: outcome.replaced } };
    } catch (error) {
      throw changeError({ operation: "edit", item: "file", name: path }, error);
    }
  },
});

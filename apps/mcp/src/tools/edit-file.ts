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
  if (shown.length === 1) return `on line ${shown[0]}`;
  if (shown.length === 2) return `at lines ${shown.join(" and ")}`;
  return `at lines ${shown.slice(0, -1).join(", ")}, and ${shown.at(-1)}`;
}

/** Gives the count if there are more matches than lines to show. */
function matchesOf({ count, lines }: { count: number; lines: readonly number[] }): string {
  const places = linesOf(lines);
  if (count > MAX_LINES) return `matches ${count} times. The first matches are ${places}`;
  return `matches ${lines.length === 1 ? "more than once " : ""}${places}`;
}

const pageIdReasons = {
  added:
    "the edit would add an ID to a page that has none. Nothing was changed. Leave out the part that adds the ID, then try again",
  changed:
    "the edit would change the page's ID. Nothing was changed. Leave out the part that changes the ID, then try again",
  removed:
    "the edit would remove the page's ID. Nothing was changed. Leave out the part that removes the ID, then try again",
  unreadable:
    "the edit would leave the page with frontmatter that can't be read. Nothing was changed. Fix the frontmatter in the edit, then try again",
} satisfies Record<Extract<Problem, { status: "page-id" }>["problem"], string>;

function problemReason(problem: Problem, edits: number): string {
  switch (problem.status) {
    case "no-match": {
      const text = edits === 1 ? "`oldText`" : `the \`oldText\` in edit ${problem.edit + 1}`;
      return `${text} wasn't found. Nothing was changed. Read the file and try again`;
    }
    case "several-matches":
      return `the \`oldText\` in edit ${problem.edit + 1} ${matchesOf(problem)}. Nothing was changed. Add more surrounding text to match only one, or set \`all\` to true to change them all`;
    case "too-large": {
      const edit = edits === 1 ? "this edit" : `edit ${problem.edit + 1}`;
      return `this file would be larger than ${problem.maxBytes / 1024 ** 2} MB after ${edit}. Nothing was changed. Tell the user what to change so they can do it themselves`;
    }
    case "page-id":
      return pageIdReasons[problem.problem];
    case "changed-again":
      return "another program kept changing the file, so your edit wasn't saved. Read it and try again";
    case "read-only":
      return "this file is read-only. Nothing was changed. Ask the user to make it writable. When they tell you to continue, try again";
    case "not-permitted":
      return "permission denied. Nothing was changed. Tell the user which path you couldn't change";
  }
}

export const editFileTool = defineTool({
  name: "edit_file",
  description:
    "Edit a text file in a Nest or repository by replacing exact text. Read the file first. Give 1 to 50 `edits`. They run in order, and if one fails, nothing is changed. Each `oldText` must match exactly once unless `all` is true. Leave out `oldText` to add `newText` on a new line at the end of the file. To rename a page and its folder, use `rename_page`.",
  input: textReplaceAction.input,
  output: z.object({ path: z.string(), replaced: z.number() }),
  changes: {
    action: textReplaceAction.facts,
    operation: "edit",
    itemName: ({ path }) => path,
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

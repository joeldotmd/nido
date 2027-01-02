import { basename, dirname, extname, join } from "node:path";
import {
  createPageAction,
  createProjectAction,
  pageFromFileAction,
  isMissingPathError,
  runAction,
} from "@nido/core";
import { z } from "zod";
import { startChange } from "../change-process.js";
import { ChangeFailedError, type ChangeWork } from "../change-work.js";
import { MAX_WAIT_MS, NestBusyError } from "../nest-turn.js";
import { changeError } from "./change-error.js";
import {
  afterChange,
  changeContext,
  dropIdMaps,
  NoFolderError,
  placeInFolder,
  placeOfFile,
} from "./change-place.js";
import { PageSchema } from "./page-details.js";
import { PlaceError } from "./place.js";
import { defineTool, type ToolContext } from "./tool.js";

const InputSchema = z.strictObject({
  folder: z.string(),
  title: z.string(),
  text: createPageAction.input.shape.text,
  kind: PageSchema.shape.kind.optional(),
});

const OutputSchema = z.object({ path: z.string(), page: PageSchema, parentPath: z.string() });

/** `folder` can also be a page's own file: `garden/page.md` or `garden.md`. */
async function parentOf(path: string, context: ToolContext) {
  const { place, real, isFolder } = await placeOfFile(path, context).catch((error: unknown) => {
    throw isMissingPathError(error) ? new NoFolderError(path) : error;
  });
  if (!isFolder && basename(real).toLowerCase() !== "page.md") return { place, file: place.path };
  return { ...(await placeInFolder(isFolder ? real : dirname(real), "page", context)), file: null };
}

export const createPageTool = defineTool({
  name: "create_page",
  description:
    "Create a page or project in a Nest. Give a `folder` and a `title`. To create a project, set `kind` to `project`. For a page, you can also give `text` without frontmatter. Projects start from a template and don't accept `text`.",
  input: InputSchema,
  output: OutputSchema,
  // This action needs every right the tool can use: a single-file page moves into a new folder.
  changes: {
    action: pageFromFileAction.facts,
    operation: "create",
    itemName: ({ title }) => title,
  },
  run: async ({ folder: path, title, text, kind = "page" }, context) => {
    try {
      if (kind === "project" && text !== undefined)
        throw new PlaceError(
          "projects don't accept text. Create the project without `text`, then add the text with `edit_file`",
        );
      const parent = await parentOf(path, context);
      const { place } = parent;
      if (place.kind !== "nest")
        throw new PlaceError(
          "pages can only be created in a Nest. Use `create_file` to create a Markdown file in this repository",
        );
      const actionContext = await changeContext(place, context);
      const created = await create();
      await afterChange(place, context);
      return {
        answer: {
          path: join(place.root, created.pagePath),
          page: { kind, title, id: created.id },
          parentPath: join(place.root, created.parentPath),
        },
      };

      /** Convert the single-file page in a separate process so it can finish if the app closes. */
      async function ranByProgram(
        work: Pick<
          Extract<ChangeWork, { action: "page from file" }>,
          "action" | "input" | "naming"
        >,
      ) {
        const { signal, maxWaitMs = MAX_WAIT_MS } = context;
        const change = startChange(
          { ...work, nestRoot: place.root, startBy: Date.now() + maxWaitMs },
          pageFromFileAction.output,
          () => dropIdMaps([place.root], context),
        );
        const end = await change.wait({ signal });
        if (end.kind === "answer") return end.answer;
        if (end.kind === "busy") throw new NestBusyError(end.running);
        if (end.kind === "failed") throw new ChangeFailedError(end.message);
        throw new Error("The server couldn't confirm whether the page was created.");
      }

      async function create() {
        if (parent.file === null) {
          const { folder } = parent;
          const made =
            kind === "project"
              ? await runAction(createProjectAction, { folder, title }, actionContext)
              : await runAction(createPageAction, { folder, title, text }, actionContext);
          return { ...made, parentPath: folder };
        }
        if (extname(parent.file).toLowerCase() !== ".md")
          throw new PlaceError(
            "`folder` points to a file that isn't a page. Give a folder or a page",
          );
        if (kind === "project")
          throw new PlaceError(
            "`folder` points to a page that is a single file, so it can't contain a project. Give a folder instead",
          );
        return ranByProgram({
          action: "page from file",
          input: { path: parent.file, title, text },
          naming: actionContext.naming,
        });
      }
    } catch (error) {
      throw changeError({ operation: "create", item: "page", name: title }, error);
    }
  },
});

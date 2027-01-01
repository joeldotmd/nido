import { join, posix } from "node:path";
import { z } from "zod";
import {
  createItem,
  createPageItem,
  NEW_PROJECT_TEMPLATES,
  UNTITLED_PAGE_TITLE,
  type CreatedPageItem,
} from "../content/create-item.js";
import { normalizeMarkdownPath } from "../content/filesystem-creation.js";
import { refuseGitIgnored } from "../content/git-ignored-path.js";
import { checkNewFileText, checkNewPageText } from "../content/new-text.js";
import { createChildPage } from "../content/page-lifecycle.js";
import { currentPath, type WritingContext } from "./context.js";
import { actionFacts } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import { FileTextSchema } from "./text-schemas.js";

type CreateContext<Answer> = WritingContext<Answer> & {
  /** Commands allow any name the file system accepts. Omit this flag to use the app's rules. */
  anyName?: boolean;
};

const CreatedItemSchema = z.strictObject({ path: z.string() });

const CreatedPageSchema = z.strictObject({
  path: z.string(),
  id: z.string(),
  pagePath: z.string(),
}) satisfies z.ZodType<CreatedPageItem>;

/**
 * Set `folder` to the parent folder relative to `context.folder`.
 * Use `.` for `context.folder` itself, which is the current folder for commands.
 */
const NamedItemSchema = z.strictObject({ folder: z.string(), name: z.string() });

type CreatedItem = z.output<typeof CreatedItemSchema>;
type CreatedPage = z.output<typeof CreatedPageSchema>;

async function createNamed(
  kind: "folder" | "file",
  { folder, name }: z.output<typeof NamedItemSchema>,
  context: CreateContext<CreatedItem>,
  text?: string,
): Promise<CreatedItem> {
  const { anyName, repositoryRoot } = context;
  const item = { kind, folder: currentPath(context, folder), name };
  if (repositoryRoot !== undefined) {
    await refuseGitIgnored(repositoryRoot, join(context.folder, item.folder, name), kind);
  }
  const ownerFromFolder = repositoryRoot !== undefined;
  return createItem(context.folder, item, { anyName, body: text, ownerFromFolder });
}

export const createFolderAction = defineWritingAction(
  actionFacts("create folder"),
  { input: NamedItemSchema, output: CreatedItemSchema },
  async (input, context: CreateContext<CreatedItem>) => createNamed("folder", input, context),
);

export const createFileAction = defineWritingAction(
  actionFacts("create file"),
  {
    input: NamedItemSchema.extend({ text: FileTextSchema.optional() }),
    output: CreatedItemSchema,
  },
  async ({ text, ...item }, context: CreateContext<CreatedItem>) => {
    if (text !== undefined && context.repositoryRoot === undefined) {
      checkNewFileText(item.name, text);
    }
    return createNamed("file", item, context, text);
  },
);

/** Adds `.md` to a name without an extension. */
export const createMarkdownAction = defineWritingAction(
  actionFacts("create markdown"),
  { input: NamedItemSchema, output: CreatedItemSchema },
  async ({ folder, name }, context: CreateContext<CreatedItem>) =>
    createNamed("file", { folder, name: normalizeMarkdownPath(name) }, context),
);

export const createPageAction = defineWritingAction(
  actionFacts("create page"),
  {
    input: z.strictObject({
      folder: z.string(),
      /** The title determines the page's folder name. The default title is “Untitled”. */
      title: z.string().optional(),
      /** Create a Collection, which starts with one table view. */
      collection: z.boolean().optional(),
      /** The page's Markdown, without frontmatter. */
      text: FileTextSchema.optional(),
    }),
    output: CreatedPageSchema,
  },
  async ({ folder, title, collection, text }, context: CreateContext<CreatedPage>) => {
    if (text !== undefined) checkNewPageText(title ?? UNTITLED_PAGE_TITLE, text);
    const kind = collection ? "collection" : "page";
    const item = { kind, folder: currentPath(context, folder), name: title } as const;
    return createPageItem(context.folder, item, { naming: context.naming, body: text });
  },
);

export const createProjectAction = defineWritingAction(
  actionFacts("create project"),
  {
    input: z.strictObject({
      folder: z.string(),
      title: z.string(),
      template: z.enum(NEW_PROJECT_TEMPLATES).optional(),
    }),
    output: CreatedPageSchema,
  },
  async ({ folder, title, template }, context: CreateContext<CreatedPage>) => {
    const { naming, anyName } = context;
    const item = { folder: currentPath(context, folder), name: title, template };
    return createPageItem(context.folder, { kind: "project", ...item }, { naming, anyName });
  },
);

const PageFromFileSchema = CreatedPageSchema.extend({
  /** Path to the parent page's folder after conversion. */
  parentPath: z.string(),
});

/** Convert `<file>.md` to a page folder, preserve its text, then create a child page. */
export const pageFromFileAction = defineWritingAction(
  actionFacts("page from file"),
  {
    input: z.strictObject({
      /** Path to the Markdown file to convert. */
      path: z.string(),
      /** The child page's title. */
      title: z.string(),
      /** The child page's Markdown, without frontmatter. */
      text: FileTextSchema.optional(),
    }),
    output: PageFromFileSchema,
  },
  async ({ path, title, text }, context: WritingContext<z.output<typeof PageFromFileSchema>>) => {
    // Check before the file becomes a folder.
    if (text !== undefined) checkNewPageText(title, text);
    const { naming } = context;
    const file = currentPath(context, path);
    const { id, page, parentPath } = await createChildPage(context.folder, file, title, {
      naming,
      body: text,
    });
    return { path: page.path, id, pagePath: page.pagePath, parentPath };
  },
  ({ path }, context) => {
    const file = currentPath(context, path);
    return [file, posix.join(posix.dirname(file), posix.parse(file).name)];
  },
);

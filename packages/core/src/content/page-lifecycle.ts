import { basename, dirname, extname, join, posix } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { recordCreatedPaths, removeCreatedPaths } from "./created-paths.js";
import { inspectContent } from "./inspect.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { createNidoPageDocument, type NidoPageMetadataInput } from "./page-metadata.js";
import { DEFAULT_PAGE_NAMING, freePageName, nameFromTitle, type PageNaming } from "./page-names.js";
import type { PageNode } from "./types.js";

type PageLifecycleFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "writeText" | "mkdir" | "readdir" | "rename" | "remove"
> &
  Pick<Partial<FileSystem>, "writeTextExclusive" | "mkdirExclusive">;

export type PageLifecycleOptions = {
  body?: string;
  metadata?: NidoPageMetadataInput;
  /** The `title:` saved beside the `nido:` block; none when left out. */
  title?: string;
  fs?: PageLifecycleFileSystem;
  idFactory?: () => string;
};

export type PageCreationResult = {
  id: string;
  page: PageNode;
};

export type ChildPageCreationResult = PageCreationResult & {
  parentPath: string;
  parentConverted: boolean;
};

async function writeNewText(
  fs: PageLifecycleFileSystem,
  path: string,
  content: string,
): Promise<void> {
  if (fs.writeTextExclusive) {
    await fs.writeTextExclusive(path, content);
    return;
  }
  if (await fs.stat(path)) throw new Error(`Path already exists: "${path}"`);
  await fs.writeText(path, content);
}

async function makeNewDirectory(fs: PageLifecycleFileSystem, path: string): Promise<void> {
  if (fs.mkdirExclusive) {
    await fs.mkdirExclusive(path);
    return;
  }
  if (await fs.stat(path)) throw new Error(`Path already exists: "${path}"`);
  await fs.mkdir(path);
}

function requirePageNode(entry: Awaited<ReturnType<typeof inspectContent>>): PageNode {
  if (!("kind" in entry) || entry.kind !== "page") {
    throw new Error("Created content did not normalize as a page");
  }
  return entry;
}

async function inspectCreatedPage(
  fs: PageLifecycleFileSystem,
  rootPath: string,
  pagePath: string,
): Promise<PageNode> {
  return requirePageNode(await inspectContent(rootPath, pagePath, { fs }));
}

export async function createPage(
  rootPath: string,
  inputPath: string,
  options: PageLifecycleOptions = {},
): Promise<PageCreationResult> {
  const fs = options.fs ?? nodeFileSystem;
  const resolved = await resolveSafeContentMutationTarget(fs, rootPath, inputPath);
  if (resolved.relativePath === ".") {
    throw new Error("Use materializePage to add page content to an existing traversal root");
  }
  if (await fs.stat(resolved.absolutePath)) {
    throw new Error(`Unable to create the page because the target already exists: "${inputPath}"`);
  }

  const parentPath = dirname(resolved.absolutePath);
  const parent = await fs.stat(parentPath);
  if (parent?.kind !== "directory") {
    throw new Error(`Page parent must already exist as a directory: "${inputPath}"`);
  }

  const id = (options.idFactory ?? createId)();
  const document = createNidoPageDocument(id, options.body ?? "", options.metadata, options.title);
  await resolveSafeContentMutationTarget(fs, rootPath, inputPath);
  const recorded = recordCreatedPaths(fs);
  try {
    await makeNewDirectory(recorded.fs, resolved.absolutePath);
    await writeNewText(recorded.fs, join(resolved.absolutePath, "page.md"), document);
  } catch (error) {
    // A write that failed halfway, such as on a full disk, leaves part of the page.
    await removeCreatedPaths(fs, recorded.created);
    throw error;
  }

  return {
    id,
    page: await inspectCreatedPage(fs, rootPath, resolved.relativePath),
  };
}

/** The title can't be used as a folder name, or all numbered alternatives are taken. */
export class PageNameError extends Error {
  constructor(
    readonly code: "no-name" | "name-taken",
    message: string,
  ) {
    super(message);
    this.name = "PageNameError";
  }
}

function titleName(title: string, naming: PageNaming): string {
  const name = nameFromTitle(title, naming);
  if (name === null) {
    throw new PageNameError(
      "no-name",
      `Unable to create \`${title}\`: the folder name would be empty`,
    );
  }
  return name;
}

/**
 * Check the title first, then the folder and page path. Report paths outside the root or through
 * symlinks here so `createPageItem` doesn't report the folder as missing.
 */
export async function checkTypedPage(
  rootPath: string,
  folderPath: string,
  title: string,
  naming: PageNaming = DEFAULT_PAGE_NAMING,
): Promise<void> {
  const name = titleName(title, naming);
  const folder = await resolveSafeContentMutationTarget(nodeFileSystem, rootPath, folderPath);
  await resolveSafeContentMutationTarget(
    nodeFileSystem,
    rootPath,
    posix.join(folder.relativePath, name),
  );
}

export type TitledPageOptions = Omit<PageLifecycleOptions, "title"> & { naming?: PageNaming };

/**
 * Save `title` as typed and store the folder name in `nido.name`. Number taken or reserved names.
 * Throw `PageNameError` if the title yields no name or the numbered alternatives run out.
 */
export async function createTitledPage(
  rootPath: string,
  folderPath: string,
  title: string,
  options: TitledPageOptions = {},
): Promise<PageCreationResult> {
  const { naming = DEFAULT_PAGE_NAMING, ...pageOptions } = options;
  const fs = pageOptions.fs ?? nodeFileSystem;
  const typed = titleName(title, naming);
  const folder = await resolveSafeContentMutationTarget(fs, rootPath, folderPath);
  const name = await freePageName(
    typed,
    async (candidate) => (await fs.stat(join(folder.absolutePath, candidate))) !== null,
    naming,
  );
  if (name === null) {
    throw new PageNameError(
      "name-taken",
      `Unable to create \`${typed}\`: no folder name was available after trying numbers 2 through 9999`,
    );
  }
  const path = folder.relativePath === "." ? name : posix.join(folder.relativePath, name);
  return createPage(rootPath, path, {
    ...pageOptions,
    title,
    metadata: { ...pageOptions.metadata, name },
  });
}

export async function materializePage(
  rootPath: string,
  folderPath: string,
  options: PageLifecycleOptions = {},
): Promise<PageCreationResult> {
  const fs = options.fs ?? nodeFileSystem;
  const resolved = await resolveSafeContentMutationTarget(fs, rootPath, folderPath);
  const folder = await fs.stat(resolved.absolutePath);
  if (folder?.kind !== "directory") {
    throw new Error(`Page materialization target must be an existing directory: "${folderPath}"`);
  }

  const pageFile = join(resolved.absolutePath, "page.md");
  if (await fs.stat(pageFile)) {
    throw new Error(`Page content already exists: "${folderPath}"`);
  }

  const id = (options.idFactory ?? createId)();
  await resolveSafeContentMutationTarget(fs, rootPath, folderPath);
  await writeNewText(
    fs,
    pageFile,
    createNidoPageDocument(id, options.body ?? "", options.metadata),
  );

  return {
    id,
    page: await inspectCreatedPage(fs, rootPath, resolved.relativePath),
  };
}

async function convertStandalonePageToContainer(
  fs: PageLifecycleFileSystem,
  rootPath: string,
  standalonePath: string,
): Promise<string> {
  const source = await resolveSafeContentMutationTarget(fs, rootPath, standalonePath);
  if (extname(source.absolutePath).toLowerCase() !== ".md") {
    throw new Error(`Standalone page conversion requires Markdown: "${standalonePath}"`);
  }
  if ((await fs.stat(source.absolutePath))?.kind !== "file") {
    throw new Error(`Standalone page does not exist as a file: "${standalonePath}"`);
  }

  const containerName = basename(source.absolutePath, extname(source.absolutePath));
  const targetRelative =
    posix.dirname(source.relativePath) === "."
      ? containerName
      : posix.join(posix.dirname(source.relativePath), containerName);
  const target = await resolveSafeContentMutationTarget(fs, rootPath, targetRelative);
  if (await fs.stat(target.absolutePath)) {
    throw new Error(`Standalone page conversion collides with existing path: "${targetRelative}"`);
  }

  const raw = await fs.readText(source.absolutePath);
  await resolveSafeContentMutationTarget(fs, rootPath, targetRelative);
  await makeNewDirectory(fs, target.absolutePath);
  try {
    const targetPage = join(target.absolutePath, "page.md");
    await writeNewText(fs, targetPage, raw);
    if ((await fs.readText(targetPage)) !== raw) {
      throw new Error("Standalone page conversion verification failed");
    }
    await resolveSafeContentMutationTarget(fs, rootPath, standalonePath);
    if ((await fs.readText(source.absolutePath)) !== raw) {
      throw new Error("Standalone page changed during conversion; refusing to remove source");
    }
    await fs.remove(source.absolutePath);
  } catch (error) {
    const children = await fs.readdir(target.absolutePath);
    if (children.every((name) => name === "page.md")) {
      await fs.remove(target.absolutePath);
    }
    throw error;
  }

  return targetRelative;
}

function validateChildName(childName: string): void {
  if (childName.includes("/") || childName.includes("\\")) {
    throw new PageNameError("no-name", `Invalid child page name: "${childName}"`);
  }
}

/**
 * Validate the child page's title and parent. Return the parent folder's relative path or `null`
 * if the parent is a standalone Markdown file.
 */
export async function childPageFolder(
  rootPath: string,
  parentPath: string,
  title: string,
  options: TitledPageOptions = {},
): Promise<string | null> {
  validateChildName(title);
  // Check the title before converting the parent so an invalid title leaves it untouched.
  titleName(title, options.naming ?? DEFAULT_PAGE_NAMING);
  const fs = options.fs ?? nodeFileSystem;
  const parent = await inspectContent(rootPath, parentPath, { fs });
  if (
    "kind" in parent &&
    parent.kind === "page" &&
    parent.representation === "standalone-markdown"
  ) {
    return null;
  }
  const resolvedParent = await resolveSafeContentMutationTarget(fs, rootPath, parentPath);
  if ((await fs.stat(resolvedParent.absolutePath))?.kind !== "directory") {
    throw new Error(
      `Child page parent must be a directory-backed page or Container: "${parentPath}"`,
    );
  }
  return resolvedParent.relativePath;
}

/**
 * Create a child with `createTitledPage`. If the parent is a standalone Markdown file, convert it
 * to a folder with `page.md` first.
 */
export async function createChildPage(
  rootPath: string,
  parentPath: string,
  title: string,
  options: TitledPageOptions = {},
): Promise<ChildPageCreationResult> {
  const folder = await childPageFolder(rootPath, parentPath, title, options);
  const parentConverted = folder === null;
  const structuralParentPath =
    folder ??
    (await convertStandalonePageToContainer(options.fs ?? nodeFileSystem, rootPath, parentPath));

  const created = await createTitledPage(rootPath, structuralParentPath, title, options);
  return {
    ...created,
    parentPath: structuralParentPath,
    parentConverted,
  };
}

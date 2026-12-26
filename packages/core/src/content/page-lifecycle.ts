import { basename, dirname, extname, join, posix } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { inspectContent } from "./inspect.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import { createNidoPageDocument, type NidoPageMetadataInput } from "./page-metadata.js";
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
    throw new Error("Created content did not normalize as a Page");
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
    throw new Error("Use materializePage to add Page content to an existing traversal root");
  }
  if (await fs.stat(resolved.absolutePath)) {
    throw new Error(`Unable to create the Page because the target already exists: "${inputPath}"`);
  }

  const parentPath = dirname(resolved.absolutePath);
  const parent = await fs.stat(parentPath);
  if (parent?.kind !== "directory") {
    throw new Error(`Page parent must already exist as a directory: "${inputPath}"`);
  }

  const id = (options.idFactory ?? createId)();
  const document = createNidoPageDocument(id, options.body ?? "", options.metadata, options.title);
  await resolveSafeContentMutationTarget(fs, rootPath, inputPath);
  await makeNewDirectory(fs, resolved.absolutePath);

  try {
    await writeNewText(fs, join(resolved.absolutePath, "page.md"), document);
  } catch (error) {
    const entries = await fs.readdir(resolved.absolutePath);
    if (entries.length === 0) await fs.remove(resolved.absolutePath);
    throw error;
  }

  return {
    id,
    page: await inspectCreatedPage(fs, rootPath, resolved.relativePath),
  };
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
    throw new Error(`Standalone Page conversion requires Markdown: "${standalonePath}"`);
  }
  if ((await fs.stat(source.absolutePath))?.kind !== "file") {
    throw new Error(`Standalone Page does not exist as a file: "${standalonePath}"`);
  }

  const containerName = basename(source.absolutePath, extname(source.absolutePath));
  const targetRelative =
    posix.dirname(source.relativePath) === "."
      ? containerName
      : posix.join(posix.dirname(source.relativePath), containerName);
  const target = await resolveSafeContentMutationTarget(fs, rootPath, targetRelative);
  if (await fs.stat(target.absolutePath)) {
    throw new Error(`Standalone Page conversion collides with existing path: "${targetRelative}"`);
  }

  const raw = await fs.readText(source.absolutePath);
  await resolveSafeContentMutationTarget(fs, rootPath, targetRelative);
  await makeNewDirectory(fs, target.absolutePath);
  try {
    const targetPage = join(target.absolutePath, "page.md");
    await writeNewText(fs, targetPage, raw);
    if ((await fs.readText(targetPage)) !== raw) {
      throw new Error("Standalone Page conversion verification failed");
    }
    await resolveSafeContentMutationTarget(fs, rootPath, standalonePath);
    if ((await fs.readText(source.absolutePath)) !== raw) {
      throw new Error("Standalone Page changed during conversion; refusing to remove source");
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
  if (
    childName.length === 0 ||
    childName === "." ||
    childName === ".." ||
    childName === ".nido" ||
    childName.includes("/") ||
    childName.includes("\\")
  ) {
    throw new Error(`Invalid child Page name: "${childName}"`);
  }
}

export async function createChildPage(
  rootPath: string,
  parentPath: string,
  childName: string,
  options: PageLifecycleOptions = {},
): Promise<ChildPageCreationResult> {
  validateChildName(childName);
  const fs = options.fs ?? nodeFileSystem;
  const parent = await inspectContent(rootPath, parentPath, { fs });

  let structuralParentPath = parentPath;
  let parentConverted = false;

  if (
    "kind" in parent &&
    parent.kind === "page" &&
    parent.representation === "standalone-markdown"
  ) {
    structuralParentPath = await convertStandalonePageToContainer(fs, rootPath, parentPath);
    parentConverted = true;
  } else {
    const resolvedParent = await resolveSafeContentMutationTarget(fs, rootPath, parentPath);
    if ((await fs.stat(resolvedParent.absolutePath))?.kind !== "directory") {
      throw new Error(
        `Child Page parent must be a directory-backed Page or Container: "${parentPath}"`,
      );
    }
    structuralParentPath = resolvedParent.relativePath;
  }

  const childPath =
    structuralParentPath === "." ? childName : posix.join(structuralParentPath, childName);
  const created = await createPage(rootPath, childPath, options);
  return {
    ...created,
    parentPath: structuralParentPath,
    parentConverted,
  };
}

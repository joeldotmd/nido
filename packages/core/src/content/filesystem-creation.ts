import { dirname, extname } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";

type CreationFileSystem = Pick<FileSystem, "stat" | "writeText" | "mkdir"> &
  Pick<Partial<FileSystem>, "writeTextExclusive" | "mkdirExclusive">;

export type FilesystemCreationKind = "container" | "file" | "markdown";

export type FilesystemCreationResult = {
  kind: FilesystemCreationKind;
  path: string;
};

export type FilesystemCreationOptions = {
  fs?: CreationFileSystem;
};

async function writeNewText(fs: CreationFileSystem, path: string, content = ""): Promise<void> {
  if (fs.writeTextExclusive) {
    await fs.writeTextExclusive(path, content);
    return;
  }
  if (await fs.stat(path)) throw new Error(`Path already exists: "${path}"`);
  await fs.writeText(path, content);
}

async function makeNewDirectory(fs: CreationFileSystem, path: string): Promise<void> {
  if (fs.mkdirExclusive) {
    await fs.mkdirExclusive(path);
    return;
  }
  if (await fs.stat(path)) throw new Error(`Path already exists: "${path}"`);
  await fs.mkdir(path);
}

async function resolveNewTarget(
  fs: CreationFileSystem,
  rootPath: string,
  inputPath: string,
): Promise<Awaited<ReturnType<typeof resolveSafeContentMutationTarget>>> {
  if (inputPath.length === 0) throw new Error("Creation path cannot be empty");

  const resolved = await resolveSafeContentMutationTarget(fs, rootPath, inputPath);
  if (resolved.relativePath === ".") {
    throw new Error("Creation target must name a path below the current content root");
  }
  if (await fs.stat(resolved.absolutePath)) {
    throw new Error(`Unable to create because the target already exists: "${inputPath}"`);
  }

  const parent = await fs.stat(dirname(resolved.absolutePath));
  if (parent?.kind !== "directory") {
    throw new Error(`Creation parent must already exist as a directory: "${inputPath}"`);
  }

  return resolved;
}

function normalizeMarkdownPath(inputPath: string): string {
  if (inputPath.endsWith("/") || inputPath.endsWith("\\")) {
    throw new Error(`Markdown creation requires a file name: "${inputPath}"`);
  }

  const extension = extname(inputPath).toLowerCase();
  if (!extension) return `${inputPath}.md`;
  if (extension === ".md" || extension === ".markdown") return inputPath;
  throw new Error(`Markdown path must end in .md or .markdown: "${inputPath}"`);
}

export async function createContainer(
  rootPath: string,
  inputPath: string,
  options: FilesystemCreationOptions = {},
): Promise<FilesystemCreationResult> {
  const fs = options.fs ?? nodeFileSystem;
  const resolved = await resolveNewTarget(fs, rootPath, inputPath);
  await resolveSafeContentMutationTarget(fs, rootPath, inputPath);
  await makeNewDirectory(fs, resolved.absolutePath);
  return { kind: "container", path: resolved.relativePath };
}

export async function createFile(
  rootPath: string,
  inputPath: string,
  options: FilesystemCreationOptions = {},
): Promise<FilesystemCreationResult> {
  if (inputPath.endsWith("/") || inputPath.endsWith("\\")) {
    throw new Error(`File creation requires a file name: "${inputPath}"`);
  }

  const fs = options.fs ?? nodeFileSystem;
  const resolved = await resolveNewTarget(fs, rootPath, inputPath);
  await resolveSafeContentMutationTarget(fs, rootPath, inputPath);
  await writeNewText(fs, resolved.absolutePath);
  return { kind: "file", path: resolved.relativePath };
}

export async function createMarkdown(
  rootPath: string,
  inputPath: string,
  options: FilesystemCreationOptions = {},
): Promise<FilesystemCreationResult> {
  const markdownPath = normalizeMarkdownPath(inputPath);
  const fs = options.fs ?? nodeFileSystem;
  const resolved = await resolveNewTarget(fs, rootPath, markdownPath);
  await resolveSafeContentMutationTarget(fs, rootPath, markdownPath);
  await writeNewText(fs, resolved.absolutePath);
  return { kind: "markdown", path: resolved.relativePath };
}

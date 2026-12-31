import { parseFrontmatter } from "../utils/frontmatter.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { inspectContent, type InspectContentOptions } from "./inspect.js";
import type { ItemSummary } from "./content-contract.js";
import {
  invalidPageMetadataMessage,
  nidoMetadataFrom,
  type NidoPageMetadata,
} from "./page-metadata.js";
import { listContent } from "./traversal.js";
import type { ContainerNode, DiscoveryEntry, FileNode, PageNode, ReferenceNode } from "./types.js";

export type GeneratedContainerActions = {
  addPageContent: true;
  createChildPage: true;
};

export type PageContentRead = {
  kind: "page";
  node: PageNode;
  body: string;
  source: string;
  /** Null when the Page has no `nido:` block, or invalid frontmatter (then `issues` says why). */
  metadata: NidoPageMetadata | null;
  issues: ItemSummary["issues"];
  children: DiscoveryEntry[];
};

export type ContainerContentRead = {
  kind: "container";
  node: ContainerNode;
  presentation: {
    kind: "generated-container";
    children: DiscoveryEntry[];
    actions: GeneratedContainerActions;
  };
};

export type FileContentRead = {
  kind: "file";
  node: FileNode;
  content:
    | { kind: "text"; text: string }
    | { kind: "unavailable"; reason: "binary-or-unsupported-text-format" };
};

export type ReferenceContentRead = {
  kind: "reference";
  node: ReferenceNode;
};

export type ContentReadResult =
  PageContentRead | ContainerContentRead | FileContentRead | ReferenceContentRead;

export type ReadContentOptions = InspectContentOptions & {
  fs?: Pick<FileSystem, "stat" | "readText" | "readdir"> & Pick<FileSystem, "readBytes">;
};

export class ContentReadError extends Error {
  readonly code: "not-readable";
  /** Why it can't be read, in plain words for people, such as "it's a symlink". */
  readonly reason: string;

  constructor(message: string, reason: string) {
    super(message);
    this.name = "ContentReadError";
    this.code = "not-readable";
    this.reason = reason;
  }
}

/** Why an entry that isn't content can't be read, in plain words. */
export function unreadableEntryReason(entryKind: string): string {
  if (entryKind === "symlink") return "it's a symlink";
  if (entryKind === "invalid-reference") return "it's a reference whose target is missing";
  return "it isn't a file, a page, or a folder";
}

/** The bytes as UTF-8 text, or null when they hold a zero byte or aren't valid UTF-8. */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function readPage(
  rootPath: string,
  node: PageNode,
  fs: Pick<FileSystem, "stat" | "readText" | "readdir">,
  options: ReadContentOptions,
): Promise<PageContentRead> {
  const page = resolvePathWithinRoot(rootPath, node.pagePath);
  const raw = await fs.readText(page.absolutePath);
  const children =
    node.representation === "page-container" ? await listContent(rootPath, node.path, options) : [];
  // Frontmatter that isn't valid YAML leaves the whole source as the body.
  let body = raw;
  let metadata: NidoPageMetadata | null = null;
  const issues: ItemSummary["issues"] = [];
  try {
    const parsed = parseFrontmatter(raw);
    body = parsed.content;
    metadata = nidoMetadataFrom(parsed.data);
  } catch (error) {
    issues.push({ code: "invalid-page-metadata", message: invalidPageMetadataMessage(error) });
  }

  return {
    kind: "page",
    node,
    body,
    source: raw,
    metadata,
    issues,
    children,
  };
}

async function readContainer(
  rootPath: string,
  node: ContainerNode,
  options: ReadContentOptions,
): Promise<ContainerContentRead> {
  return {
    kind: "container",
    node,
    presentation: {
      kind: "generated-container",
      children: await listContent(rootPath, node.path, options),
      actions: {
        addPageContent: true,
        createChildPage: true,
      },
    },
  };
}

async function readFile(
  rootPath: string,
  node: FileNode,
  fs: Pick<FileSystem, "readText" | "readBytes">,
): Promise<FileContentRead> {
  const file = resolvePathWithinRoot(rootPath, node.path);
  const text = fs.readBytes
    ? decodeText(await fs.readBytes(file.absolutePath))
    : await fs.readText(file.absolutePath);

  return {
    kind: "file",
    node,
    content:
      text === null
        ? { kind: "unavailable", reason: "binary-or-unsupported-text-format" }
        : { kind: "text", text },
  };
}

export async function readContent(
  rootPath: string,
  inputPath: string,
  options: ReadContentOptions = {},
): Promise<ContentReadResult> {
  const fs = options.fs ?? nodeFileSystem;
  const entry = await inspectContent(rootPath, inputPath, options);

  if (!("kind" in entry)) {
    throw new ContentReadError(
      `Content entry is not readable: "${entry.path}" (${entry.entryKind})`,
      unreadableEntryReason(entry.entryKind),
    );
  }

  switch (entry.kind) {
    case "page":
      return readPage(rootPath, entry, fs, options);
    case "container":
      return readContainer(rootPath, entry, options);
    case "file":
      return readFile(rootPath, entry, fs);
    case "reference":
      return { kind: "reference", node: entry };
  }
}

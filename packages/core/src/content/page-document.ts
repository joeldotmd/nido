import { createHash } from "node:crypto";
import { isInternalPath } from "../filesystem/nest-exclusions.js";
import type {
  LinkTarget,
  PageDocument,
  PageDocumentUnchanged,
  PageLinks,
} from "./content-contract.js";
import { openNestFile } from "./file-bytes.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { inspectContent } from "./inspect.js";
import type { LinkReference } from "./link-resolution.js";
import type { MarkdownSourceParser } from "./markdown/markdown-parser.js";
import { linkReferenceOf, linkReferences, parsedLinks, pageBlocks } from "./page-blocks.js";
import { invalidPageMetadataMessage, readNidoPageMetadata } from "./page-metadata.js";
import { ContentReadError, decodeText } from "./read.js";
import { utf8Offsets } from "./utf8-offsets.js";

/** `pagePath` is the Page's Markdown file, not its folder. */
export type PageLinkResolver = (pagePath: string, link: LinkReference) => Promise<LinkTarget>;

export type ReadPageDocumentOptions = {
  parser: MarkdownSourceParser;
  resolveLink: PageLinkResolver;
};

const BOM_BYTES = [0xef, 0xbb, 0xbf];
function metadataOf(head: string): Pick<PageDocument, "pageId" | "metadata"> {
  try {
    const metadata = readNidoPageMetadata(head);
    return {
      pageId: metadata?.id ?? null,
      metadata: { role: metadata?.role ?? null, issues: [] },
    };
  } catch (error) {
    const issue = {
      code: "invalid-page-metadata" as const,
      message: invalidPageMetadataMessage(error),
    };
    return { pageId: null, metadata: { role: null, issues: [issue] } };
  }
}

async function readBytes(nestRoot: string, path: string): Promise<Uint8Array> {
  const file = await openNestFile(nestRoot, path);
  try {
    return await file.handle.readFile();
  } finally {
    await file.handle.close();
  }
}

type PageFile = { pagePath: string; bytes: Uint8Array; revision: string };

/** The Markdown file of the Page, Page folder or Markdown file at `path`, from the Nest's top. */
export async function pageFilePath(nestRoot: string, path: string): Promise<string> {
  // A Page doesn't need to know whether it is a repository, so Git isn't asked.
  const entry = await inspectContent(nestRoot, path, { isRepositoryRoot: async () => false });
  if (!("kind" in entry) || entry.kind !== "page") {
    throw new ContentReadError(`Content path is not a Page: "${path}"`, "it isn't a Page");
  }
  return entry.pagePath;
}

async function readPageFile(nestRoot: string, path: string): Promise<PageFile> {
  const pagePath = await pageFilePath(nestRoot, path);
  const bytes = await readBytes(nestRoot, pagePath);
  const revision = createHash("sha256").update(bytes).digest("hex");
  return { pagePath, bytes, revision };
}

/** The Page's text, parsed, and the target of each link it holds, each target resolved once. */
async function readLinks(
  path: string,
  { pagePath, bytes }: PageFile,
  options: ReadPageDocumentOptions,
) {
  const text = decodeText(bytes);
  if (text === null)
    throw new ContentReadError(`Page is not UTF-8 text: "${path}"`, "it isn't valid UTF-8 text");

  const frontmatter = frontmatterBounds(text);
  const parsed = options.parser.parse(text, frontmatter?.bodyStart ?? 0);
  const targets = new Map<string, LinkTarget>();
  for (const link of linkReferences(parsed, text)) {
    const key = JSON.stringify(link);
    if (!targets.has(key)) targets.set(key, await options.resolveLink(pagePath, link));
  }
  const targetOf = (link: LinkReference) => targets.get(JSON.stringify(link))!;
  return { text, frontmatter, parsed, targetOf };
}

async function documentOf(
  path: string,
  file: PageFile,
  options: ReadPageDocumentOptions,
): Promise<PageDocument> {
  const { pagePath, bytes, revision } = file;
  const { text, frontmatter, parsed, targetOf } = await readLinks(path, file, options);
  // The decoded text has no BOM, but the byte offsets count it.
  const bom = BOM_BYTES.every((byte, index) => bytes[index] === byte) ? BOM_BYTES.length : 0;

  return {
    schema: "nido.page-document.v1",
    ...(frontmatter
      ? metadataOf(text.slice(0, frontmatter.bodyStart))
      : { pageId: null, metadata: { role: null, issues: [] } }),
    revision,
    text,
    bom: bom > 0,
    // Core refuses to write Nido's and Git's own files.
    writable: !isInternalPath(pagePath),
    frontmatter: frontmatter ? { start: 0, end: frontmatter.closingEnd } : null,
    blocks: pageBlocks(parsed, {
      source: text,
      byteOffset: utf8Offsets(text, bom),
      // `linkReferences` walks the same blocks `pageBlocks` shows, so every link is resolved.
      linkTarget: targetOf,
    }),
  };
}

/**
 * Frontmatter is a range in the returned text, not a block. Block IDs are read but never created.
 */
export async function readPageDocument(
  nestRoot: string,
  path: string,
  options: ReadPageDocumentOptions,
): Promise<PageDocument> {
  return documentOf(path, await readPageFile(nestRoot, path), options);
}

/**
 * The document the Page at `path` would have with `text`, without reading or writing its file.
 */
export async function pageDocumentOfText(
  nestRoot: string,
  path: string,
  text: string,
  bom: boolean,
  options: ReadPageDocumentOptions,
): Promise<PageDocument> {
  // After a merge, the editor may need Core’s interpretation of its edits alone.
  // Parse the supplied text because the file also contains outside changes.
  const pagePath = await pageFilePath(nestRoot, path);
  const bytes = new TextEncoder().encode((bom ? "\uFEFF" : "") + text);
  const revision = createHash("sha256").update(bytes).digest("hex");
  return documentOf(path, { pagePath, bytes, revision }, options);
}

/**
 * Cheaper than the document, so a view can call it again when a file a link names is made or
 * renamed. Links come in source order, with the ranges and targets the document gives them.
 */
export async function readPageLinks(
  nestRoot: string,
  path: string,
  options: ReadPageDocumentOptions,
): Promise<PageLinks> {
  const file = await readPageFile(nestRoot, path);
  const { text, parsed, targetOf } = await readLinks(path, file, options);
  return {
    schema: "nido.page-links.v1",
    revision: file.revision,
    links: parsedLinks(parsed, text).map((item) => ({
      range: item.range,
      link: targetOf(linkReferenceOf(item)!),
    })),
  };
}

/** A matching revision skips parsing and returns only the unchanged marker and revision. */
export async function readPageDocumentUnless(
  nestRoot: string,
  path: string,
  revision: string,
  options: ReadPageDocumentOptions,
): Promise<PageDocument | PageDocumentUnchanged> {
  const file = await readPageFile(nestRoot, path);
  if (file.revision === revision) {
    return { schema: "nido.page-document.v1", unchanged: true, revision };
  }
  return documentOf(path, file, options);
}

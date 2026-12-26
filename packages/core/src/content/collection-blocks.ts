// The pages whose collection blocks show a Collection, and the blocks' lists of views after one of
// its views is renamed or removed. A block's link moves as any link (`move-links.ts`), so a
// moved Collection's blocks keep working; only the marker line is written here.

import { posix, resolve } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readNestCatalog } from "./catalog-items.js";
import {
  collectionBlocks,
  renamedInBlockViews,
  withBlockViews,
  type BlockViewsChange,
  type CollectionBlock,
} from "./collection-block.js";
import { buildIdMap } from "./id-map.js";
import { resolveLink, type LinkReference } from "./link-resolution.js";
import type { MarkdownSourceParser } from "./markdown/markdown-parser.js";
import { catalogMarkdownFiles, eachLimited, readFileBytes, remembering } from "./move-links.js";
import {
  rewritePageFile,
  type PageFileSaveOptions,
  type PageWriteFailure,
} from "./page-edit/page-file-save.js";
import { decodeText } from "./read.js";

/** A page whose blocks show the Collection: its Markdown file, and those blocks. */
export type CollectionBlockPage = { path: string; blocks: CollectionBlock[] };

/** A Markdown file whose blocks couldn't be read. */
export type UncheckedBlockFile = { path: string; reason: "unreadable" | "not-utf8" };

export type CollectionBlockPages = {
  /** Sorted by path. */
  pages: CollectionBlockPage[];
  unchecked: UncheckedBlockFile[];
};

/** A page that shows the Collection but couldn't be written, and why. */
export type SkippedBlockPage = { path: string; reason: PageWriteFailure["status"] | "failed" };

export type CollectionBlockUpdate = {
  /** The pages written, sorted by path. */
  updated: string[];
  skipped: SkippedBlockPage[];
  /** False if the scan failed. Check this before treating an empty result as no matches. */
  checked: boolean;
};

export type CollectionBlocksOptions = Pick<PageFileSaveOptions, "platform" | "fs"> & {
  parser?: MarkdownSourceParser;
  /** Save read-only pages too. They stay read-only. */
  writeAnyway?: boolean;
  /**
   * Runs each page's write, such as in the queue the API keeps for that page, so a save made to it
   * at the same moment doesn't race; the write runs as it is without one.
   */
  runWrite?: <Result>(path: string, write: () => Promise<Result>) => Promise<Result>;
};

type Showing = (pagePath: string, block: CollectionBlock) => Promise<boolean>;

/**
 * The Nest's Markdown files, and whether a block in one shows the Collection at `collection`: its
 * link leads there.
 */
async function showingCollection(
  nestRoot: string,
  collection: string,
): Promise<{ files: string[]; showing: Showing }> {
  const nest = resolve(nestRoot);
  const catalog = await readNestCatalog(nest, nodeFileSystem, { fresh: true });
  const idMap = await buildIdMap(nest, { catalog });
  const lookups = remembering(nodeFileSystem);
  const resolutions = new Map<string, Promise<boolean>>();
  const target = posix.normalize(collection).replace(/\/$/u, "");
  const showing: Showing = (pagePath, block) => {
    if (block.link === null) return Promise.resolve(false);
    const reference: LinkReference = block.link.reference;
    const key = JSON.stringify([posix.dirname(pagePath), reference]);
    let showing = resolutions.get(key);
    if (!showing) {
      showing = resolveLink(nest, pagePath, reference, { nestId: nest, idMap, fs: lookups }).then(
        (found) => found.kind === "item" && found.path === target,
        // The system can refuse a link's path, such as one that's too long. Skip that block only.
        () => false,
      );
      resolutions.set(key, showing);
    }
    return showing;
  };
  return { files: catalogMarkdownFiles(catalog.entries), showing };
}

async function blocksShowing(
  text: string,
  pagePath: string,
  showing: Showing,
  parser?: MarkdownSourceParser,
): Promise<CollectionBlock[] | null> {
  const blocks = collectionBlocks(text, parser);
  if (blocks === null) return null;
  const shown: CollectionBlock[] = [];
  for (const block of blocks) if (await showing(pagePath, block)) shown.push(block);
  return shown;
}

/** The text with each block that shows the Collection and lists the view changed. */
async function changedBlocks(
  text: string,
  pagePath: string,
  showing: Showing,
  change: BlockViewsChange,
  options: Pick<CollectionBlocksOptions, "parser">,
): Promise<string> {
  const name = "rename" in change ? change.rename : change.remove;
  const blocks = await blocksShowing(text, pagePath, showing, options.parser);
  let changed = text;
  // From the last block back, so the earlier ones' places stay right.
  for (const block of [...(blocks ?? [])].reverse()) {
    if (!block.views?.includes(name)) continue;
    changed = withBlockViews(changed, block, renamedInBlockViews(block.views, change));
  }
  return changed;
}

/**
 * Update matching markers as part of a page write already in progress.
 * Return the original text if we can't resolve links across the Nest.
 */
export async function withCollectionBlocks(
  nestRoot: string,
  collection: string,
  pagePath: string,
  text: string,
  change: BlockViewsChange,
  options: Pick<CollectionBlocksOptions, "parser"> = {},
): Promise<string> {
  if (!text.includes("nido:collection")) return text;
  try {
    const { showing } = await showingCollection(nestRoot, collection);
    return await changedBlocks(text, pagePath, showing, change, options);
  } catch {
    return text;
  }
}

async function findWith(
  nestRoot: string,
  { files, showing }: Awaited<ReturnType<typeof showingCollection>>,
  parser?: MarkdownSourceParser,
): Promise<CollectionBlockPages> {
  const nest = resolve(nestRoot);
  const found: CollectionBlockPages = { pages: [], unchecked: [] };
  await eachLimited(files, async (path) => {
    let text: string | null;
    try {
      text = decodeText(await readFileBytes(nodeFileSystem, resolve(nest, ...path.split("/"))));
    } catch {
      found.unchecked.push({ path, reason: "unreadable" });
      return;
    }
    if (text === null) {
      found.unchecked.push({ path, reason: "not-utf8" });
      return;
    }
    const blocks = await blocksShowing(text, path, showing, parser);
    if (blocks === null) found.unchecked.push({ path, reason: "unreadable" });
    else if (blocks.length > 0) found.pages.push({ path, blocks });
  });
  const byPath = (a: { path: string }, b: { path: string }) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  found.pages.sort(byPath);
  found.unchecked.sort(byPath);
  return found;
}

/**
 * The pages in the Nest whose collection blocks show the Collection whose folder is `collection`,
 * by where each block's link leads, as a page read resolves it. Never writes.
 */
export async function findCollectionBlocks(
  nestRoot: string,
  collection: string,
  options: Pick<CollectionBlocksOptions, "parser"> = {},
): Promise<CollectionBlockPages> {
  return findWith(nestRoot, await showingCollection(nestRoot, collection), options.parser);
}

/**
 * After changeCollection releases the Collection page, pass its blocks
 * result here. Apply changes in order so a second rename finds the name
 * saved by the first. Reread each page before editing its markers to
 * preserve changes made since the scan.
 */
export async function updateCollectionBlocks(
  nestRoot: string,
  collection: string,
  change: BlockViewsChange,
  options: CollectionBlocksOptions = {},
): Promise<CollectionBlockUpdate> {
  let scan: Awaited<ReturnType<typeof showingCollection>>;
  let found: CollectionBlockPages;
  try {
    scan = await showingCollection(nestRoot, collection);
    found = await findWith(nestRoot, scan, options.parser);
  } catch {
    // The view's change is already saved; the blocks that list it show it as a missing view.
    return { updated: [], skipped: [], checked: false };
  }
  const name = "rename" in change ? change.rename : change.remove;
  // Only the search lists unreadable files. We can't tell whether they contain matching blocks.
  const update: CollectionBlockUpdate = { updated: [], skipped: [], checked: true };
  for (const page of found.pages) {
    if (!page.blocks.some((block) => block.views?.includes(name))) continue;
    try {
      const write = () =>
        rewritePageFile(
          nestRoot,
          page.path,
          options.writeAnyway ?? false,
          options,
          async (file) => {
            const text = await changedBlocks(file.text, page.path, scan.showing, change, options);
            return text === file.text ? { answer: null } : { write: text, saved: null };
          },
        );
      const result = await (options.runWrite ? options.runWrite(page.path, write) : write());
      if ("status" in result) update.skipped.push({ path: page.path, reason: result.status });
      else if ("saved" in result) update.updated.push(page.path);
    } catch {
      update.skipped.push({ path: page.path, reason: "failed" });
    }
  }
  return update;
}

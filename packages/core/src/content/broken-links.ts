import { posix, resolve } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readNestCatalog } from "./catalog-items.js";
import type { LinkTarget } from "./content-contract.js";
import { buildIdMap } from "./id-map.js";
import { resolveLink } from "./link-resolution.js";
import type { MarkdownSourceParser } from "./markdown/markdown-parser.js";
import {
  catalogMarkdownFiles,
  eachLimited,
  lineOf,
  linksIn,
  readFileBytes,
  remembering,
} from "./move-links.js";
import { linkReferenceOf } from "./page-blocks.js";
import { decodeText } from "./read.js";

export type BrokenLinkReason = Extract<LinkTarget, { kind: "broken" }>["reason"];

export type BrokenLink = {
  /** The file holding the link, from the Nest's top. */
  path: string;
  /** The line the link starts on, from 1. */
  line: number;
  /** The whole link as written. */
  link: string;
  reason: BrokenLinkReason;
};

/** A Markdown file whose links couldn't be read. */
export type UncheckedLinkFile = { path: string; reason: "unreadable" | "not-utf8" };

export type BrokenLinksReport = {
  /** Sorted by file, then line. */
  links: BrokenLink[];
  unchecked: UncheckedLinkFile[];
};

/**
 * A link counts as broken exactly when a Page read shows it broken (`resolveLink`), which includes
 * ambiguous, unsafe and browser-blocked links. A file that can't be read or parsed is listed as
 * unchecked. Never writes.
 */
export async function findBrokenLinks(
  nestRootPath: string,
  options: { parser?: MarkdownSourceParser } = {},
): Promise<BrokenLinksReport> {
  const nest = resolve(nestRootPath);
  const catalog = await readNestCatalog(nest, nodeFileSystem, { fresh: true });
  const idMap = await buildIdMap(nest, { catalog });
  const report: BrokenLinksReport = { links: [], unchecked: [] };
  // Many links ask about the same folders and files, so each lookup is made once.
  const lookups = remembering(nodeFileSystem);
  const resolutions = new Map<string, ReturnType<typeof resolveLink>>();

  await eachLimited(catalogMarkdownFiles(catalog.entries), async (path) => {
    let bytes: Uint8Array;
    try {
      bytes = await readFileBytes(nodeFileSystem, resolve(nest, ...path.split("/")));
    } catch {
      report.unchecked.push({ path, reason: "unreadable" });
      return;
    }
    const text = decodeText(bytes);
    if (text === null) {
      report.unchecked.push({ path, reason: "not-utf8" });
      return;
    }
    // Every link form Nido reads starts with a bracket.
    if (!text.includes("[")) return;
    const links = linksIn(text, options.parser);
    if (!links) {
      report.unchecked.push({ path, reason: "unreadable" });
      return;
    }
    for (const link of links) {
      const reference = linkReferenceOf(link)!;
      // A link resolves from its file's folder, except a Markdown link to the file itself.
      const toItself = reference.kind === "markdown" && reference.href.split(/[#?]/u, 1)[0] === "";
      const key = JSON.stringify([toItself ? path : posix.dirname(path), reference]);
      let resolving = resolutions.get(key);
      if (!resolving) {
        resolving = resolveLink(nest, path, reference, { nestId: nest, idMap, fs: lookups });
        resolutions.set(key, resolving);
      }
      const target = await resolving;
      if (target.kind !== "broken") continue;
      report.links.push({
        path,
        line: lineOf(text, link.range.start),
        link: text.slice(link.range.start, link.range.end),
        reason: target.reason,
      });
    }
  });

  report.links.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  report.unchecked.sort((a, b) => a.path.localeCompare(b.path));
  return report;
}

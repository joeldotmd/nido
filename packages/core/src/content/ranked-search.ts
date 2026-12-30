import { posix } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readInOrder } from "./entry-reads.js";
import { openNestFile } from "./file-bytes.js";
import type { FileSearchCut } from "./file-search.js";
import { walkFiles, type WalkFilesOptions } from "./file-walk.js";
import { foldedMatcher, type FoldedMatcher } from "./folded-words.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { compareNames } from "./item-sort.js";
import { isCollectionFolder, type CollectionFolders } from "./listing.js";
import { mediaInfoFor } from "./media-types.js";
import { headFrom } from "./page-head-cache.js";
import { titleFromName } from "./page-title.js";
import { stopAfter } from "./search-stop.js";
import { readSearchedFile } from "./text-search-read.js";

export type RankedSearchOptions = Pick<
  WalkFilesOptions,
  "hidden" | "git" | "signal" | "maxEntries"
> & {
  /** Recognize pages and Collection items only inside a Nest. */
  inNest: boolean;
  maxResults: number;
  maxTimeMs?: number;
};

/**
 * Best matches first. The first four ranks require the full phrase. For `words-in-text`,
 * some words can come from the name, title, or path.
 */
export const RANKS = [
  "same-name",
  "phrase-in-name",
  "phrase-in-path",
  "phrase-in-text",
  "words-in-name",
  "words-in-path",
  "words-in-text",
] as const;
export type Rank = (typeof RANKS)[number];

export type RankedItem = {
  /** The page folder or the file itself. */
  path: string;
  /** The file itself. For a page folder, its `page.md`. */
  filePath: string;
  /** Only pages and Collection items can have titles. */
  title: string | null;
  rank: Rank;
  /** One line of body text around the match, or the start of the body if it has no match. */
  snippet: string;
};

export type RankedSearch = {
  items: RankedItem[];
  /** Number of matches before applying `maxResults`. */
  count: number;
  /** How many of the query's words each result has. */
  matchedWords: number;
  /** How many different words the query has. */
  words: number;
  cutBy: FileSearchCut | null;
};

const SNIPPET_BEFORE = 80;
const SNIPPET_AFTER = 160;

/** Read up to 2 MiB per file. Keep batches small so timers can run. */
const FILES_AT_ONCE = 16;

/** Nido's own block in the frontmatter, such as the page's ID. */
const NIDO_BLOCK = /^nido:.*(?:\r?\n(?:[ \t]+.*|(?=\r?\n)))*/mu;

type Candidate = Pick<RankedItem, "path" | "filePath"> & { kind: "page" | "markdown" | "file" };

type Query = {
  words: FoldedMatcher[];
  /** Prefer the longest matching word when the phrase is absent. */
  longestFirst: FoldedMatcher[];
  phrase: FoldedMatcher;
  exactly: FoldedMatcher;
};

/** Returns null when the query has no words. */
function parseQuery(query: string): Query | null {
  const words = [...new Set(query.split(/\s+/u).filter((word) => word !== ""))];
  if (words.length === 0) return null;
  const all = query.trim().split(/\s+/u);
  const longest = [...words].sort((a, b) => b.length - a.length);
  return {
    words: words.map((word) => foldedMatcher([word])),
    longestFirst: longest.map((word) => foldedMatcher([word])),
    phrase: foldedMatcher(all),
    exactly: foldedMatcher(all, { whole: true }),
  };
}

function candidateFor(filePath: string, inNest: boolean): Candidate {
  if (!inNest || !filePath.toLowerCase().endsWith(".md")) {
    return { path: filePath, filePath, kind: "file" };
  }
  const folder = posix.dirname(filePath);
  if (posix.basename(filePath) === "page.md" && folder !== ".") {
    return { path: folder, filePath, kind: "page" };
  }
  return { path: filePath, filePath, kind: "markdown" };
}

/** Split off the frontmatter so a snippet shows the text itself. */
function partsOf(text: string): { properties: string; body: string } {
  const bounds = frontmatterBounds(text);
  if (!bounds) return { properties: "", body: text };
  const properties = text.slice(0, bounds.closingAt).replace(NIDO_BLOCK, "");
  return { properties, body: text.slice(bounds.bodyStart) };
}

function snippetFrom(body: string, { phrase, longestFirst }: Query): string {
  let found = phrase(body);
  for (const word of longestFirst) found ??= word(body);
  const { start, end } = found ?? { start: 0, end: 0 };
  const from = Math.max(0, start - SNIPPET_BEFORE);
  const text = found
    ? body.slice(from, end + SNIPPET_AFTER)
    : body.trimStart().slice(0, SNIPPET_AFTER);
  // A cut can split a character that takes two code units.
  return text.toWellFormed().replaceAll("\uFFFD", "").replace(/\s+/gu, " ").trim();
}

type Texts = { path: string; title: string | null; properties: string; body: string };

function rankOf(query: Query, { path, title, properties, body }: Texts) {
  const name = posix.basename(path);
  const names = [name, name.slice(0, name.length - posix.extname(name).length), title ?? ""];
  const inNames = `${name}\n${title ?? ""}`;
  const has = (texts: string[]) => (word: FoldedMatcher) => texts.some((text) => word(text));
  const everywhere = [inNames, path, body, properties];
  const present = query.words.filter(has(everywhere));
  if (present.length === 0) return null;
  const all = present.length === query.words.length;
  const phraseIn = (texts: string[]) => all && has(texts)(query.phrase);
  let rank: Rank;
  if (all && has(names)(query.exactly)) rank = "same-name";
  else if (phraseIn([name, title ?? ""])) rank = "phrase-in-name";
  else if (phraseIn([path])) rank = "phrase-in-path";
  else if (phraseIn([body, properties])) rank = "phrase-in-text";
  else if (present.every(has([inNames]))) rank = "words-in-name";
  else if (present.every(has([inNames, path]))) rank = "words-in-path";
  else rank = "words-in-text";
  return { rank, matched: present.length };
}

/** Compares by rank, then by title or path. */
export function compareRanked(
  a: Pick<RankedItem, "path" | "title" | "rank">,
  b: Pick<RankedItem, "path" | "title" | "rank">,
): number {
  return (
    RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank) ||
    compareNames(a.title ?? a.path, b.title ?? b.path) ||
    (a.path < b.path ? -1 : 1)
  );
}

/**
 * Searches names, titles, paths, and text regardless of case or accents. Keeps only items
 * that match the most query words. Returns null for a blank query.
 *
 * Reads files directly without updating the index. Checks matching paths first, then pages
 * and other Markdown files, in case time runs out.
 */
export async function searchRanked(
  rootPath: string,
  queryText: string,
  { inNest, maxResults, maxTimeMs, signal, ...walkOptions }: RankedSearchOptions,
): Promise<RankedSearch | null> {
  const query = parseQuery(queryText);
  if (!query) return null;
  const stop = stopAfter({ signal, maxTimeMs });
  try {
    const walk = await walkFiles(rootPath, ".", { ...walkOptions, signal: stop.signal });
    const candidates = walk.entries
      .filter(({ kind }) => kind === "file")
      .map(({ path }) => candidateFor(path, inNest));
    const inPath = ({ path }: Candidate) => query.words.some((word) => word(path));
    const priority = (candidate: Candidate): 0 | 1 | 2 | 3 =>
      inPath(candidate)
        ? 0
        : candidate.kind === "page"
          ? 1
          : /\.md$/iu.test(candidate.path)
            ? 2
            : 3;
    const byPriority = Map.groupBy(candidates, priority);
    const ordered = ([0, 1, 2, 3] as const).flatMap((group) => byPriority.get(group) ?? []);

    const collectionFolders: CollectionFolders = new Map();
    // Use a Markdown file's title only for a page or Collection item.
    const titleOf = async ({ path, kind }: Candidate, text: string) => {
      if (kind === "file") return null;
      const { title } = headFrom(text, true);
      if (kind === "page") return title ?? titleFromName(posix.basename(path));
      if (title === null) return null;
      const folder = posix.dirname(path);
      const inCollection = await isCollectionFolder(
        rootPath,
        folder,
        nodeFileSystem,
        undefined,
        collectionFolders,
      );
      return inCollection ? title : null;
    };
    let matchedWords = 0;
    let results: RankedItem[] = [];
    const add = async (candidate: Candidate, text: string) => {
      const { path, filePath, kind } = candidate;
      const parts = kind === "file" ? { properties: "", body: text } : partsOf(text);
      const title = await titleOf(candidate, text);
      const found = rankOf(query, { path, title, ...parts });
      if (!found || found.matched < matchedWords) return;
      if (found.matched > matchedWords) results = [];
      matchedWords = found.matched;
      const snippet = snippetFrom(parts.body, query);
      results.push({ path, filePath, title, rank: found.rank, snippet });
    };

    let stopped = walk.stopped !== null;
    for (let from = 0; from < ordered.length; from += FILES_AT_ONCE) {
      const batch = ordered.slice(from, from + FILES_AT_ONCE);
      const contents = await readInOrder(rootPath, batch, async ({ filePath }) => {
        if (stop.signal.aborted || !mediaInfoFor(posix.basename(filePath)).text) return "";
        const file = await readSearchedFile(rootPath, filePath, { open: openNestFile });
        return file.kind === "text" ? file.text : "";
      });
      for (const [index, candidate] of batch.entries()) await add(candidate, contents[index] ?? "");
      await nextTurn();
      if (!stop.signal.aborted) continue;
      stopped = true;
      // Check the remaining listed paths without opening more files.
      for (const candidate of ordered.slice(from + FILES_AT_ONCE)) {
        if (inPath(candidate)) await add(candidate, "");
      }
      break;
    }

    const items = results.sort(compareRanked);
    return {
      items: items.slice(0, maxResults),
      count: items.length,
      matchedWords,
      words: query.words.length,
      cutBy: stopped
        ? stop.signal.aborted
          ? stop.reason()
          : "entries"
        : items.length > maxResults
          ? "results"
          : null,
    };
  } finally {
    stop.clear();
  }
}

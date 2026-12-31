import { posix } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readInOrder } from "./entry-reads.js";
import { openNestFile } from "./file-bytes.js";
import type { FileSearchCut } from "./file-search.js";
import { walkFiles, type WalkFilesOptions } from "./file-walk.js";
import { foldedMatcher, SearchedText, type FoldedMatcher } from "./folded-words.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { compareNames } from "./item-sort.js";
import { isCollectionFolder, type CollectionFolders } from "./listing.js";
import { mediaInfoFor } from "./media-types.js";
import { headFrom } from "./page-head-cache.js";
import { titleFromName } from "./page-title.js";
import { stopAfter } from "./search-stop.js";
import { readSearchedFile, type SearchedFile } from "./text-search-read.js";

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
  /** Number of matches found before applying `maxResults`. A stopped search can miss some. */
  count: number;
  /** How many of the query's words each result has. */
  matchedWords: number;
  /** How many different words the query has. */
  words: number;
  unreadableFolders: number;
  /** Files we couldn't read can still match by name or path. */
  unreadableFiles: number;
  tooLargeFiles: number;
  cutBy: FileSearchCut | null;
};

const SNIPPET_BEFORE = 80;
const SNIPPET_AFTER = 160;

/** Read up to 2 MiB per file. Keep batches small so timers can run. */
const FILES_AT_ONCE = 16;

/** Yield between groups of paths so other work can run. */
const PATHS_AT_ONCE = 200;

/** Extra time to check paths after `maxTimeMs` runs out. */
const PATHS_AFTER_STOP_MS = 250;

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
  // Keep the value but drop the property name so "title" doesn't match every page.
  const properties = text
    .slice(0, bounds.closingAt)
    .replace(NIDO_BLOCK, "")
    .replace(/^title[ \t]*:/mu, "");
  return { properties, body: text.slice(bounds.bodyStart) };
}

/** Copy titles and snippets so a string slice can't keep the whole file in memory. */
const copied = (text: string) => Buffer.from(text).toString();

function snippetFrom(searched: SearchedText, { phrase, longestFirst }: Query): string {
  const body = searched.original;
  let found = phrase.find(searched);
  for (const word of longestFirst) found ??= word.find(searched);
  const { start, end } = found ?? { start: 0, end: 0 };
  const from = Math.max(0, start - SNIPPET_BEFORE);
  const text = found
    ? body.slice(from, end + SNIPPET_AFTER)
    : body.trimStart().slice(0, SNIPPET_AFTER);
  // A cut can split a character that takes two code units.
  return copied(text.toWellFormed().replaceAll("\uFFFD", "").replace(/\s+/gu, " ").trim());
}

type Texts = {
  path: string;
  title: string | null;
  properties: SearchedText;
  body: SearchedText;
};

function rankOf(query: Query, { path: itemPath, title: itemTitle, properties, body }: Texts) {
  const itemName = posix.basename(itemPath);
  const path = new SearchedText(itemPath);
  const name = new SearchedText(itemName);
  const stem = new SearchedText(posix.basename(itemName, posix.extname(itemName)));
  const title = new SearchedText(itemTitle ?? "");
  const has = (texts: SearchedText[]) => (word: FoldedMatcher) =>
    texts.some((text) => word.isIn(text));
  const everywhere = [name, title, path, body, properties];
  const present = query.words.filter(has(everywhere));
  if (present.length === 0) return null;
  const all = present.length === query.words.length;
  const phraseIn = (texts: SearchedText[]) => all && has(texts)(query.phrase);
  let rank: Rank;
  if (all && has([name, stem, title])(query.exactly)) rank = "same-name";
  else if (phraseIn([name, title])) rank = "phrase-in-name";
  else if (phraseIn([path])) rank = "phrase-in-path";
  else if (phraseIn([body, properties])) rank = "phrase-in-text";
  else if (present.every(has([name, title]))) rank = "words-in-name";
  else if (present.every(has([name, title, path]))) rank = "words-in-path";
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
    const inPath = ({ path }: Candidate) =>
      query.words.some((word) => word.isIn(new SearchedText(path)));
    const priority = (candidate: Candidate): 0 | 1 | 2 | 3 =>
      inPath(candidate)
        ? 0
        : candidate.kind === "page"
          ? 1
          : /\.md$/iu.test(candidate.path)
            ? 2
            : 3;
    const byPriority: Record<0 | 1 | 2 | 3, Candidate[]> = { 0: [], 1: [], 2: [], 3: [] };
    for (const [index, candidate] of candidates.entries()) {
      if (index % PATHS_AT_ONCE === 0) await nextTurn();
      byPriority[priority(candidate)].push(candidate);
    }
    const ordered = ([0, 1, 2, 3] as const).flatMap((group) => byPriority[group]);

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
    let count = 0;
    let best: RankedItem[] = [];
    const keepBest = () => {
      best = best.sort(compareRanked).slice(0, maxResults);
    };
    const add = async (candidate: Candidate, text: string) => {
      const { path, filePath, kind } = candidate;
      const parts = kind === "file" ? { properties: "", body: text } : partsOf(text);
      const properties = new SearchedText(parts.properties);
      const body = new SearchedText(parts.body);
      const title = await titleOf(candidate, text);
      const found = rankOf(query, { path, title, properties, body });
      if (!found || found.matched < matchedWords) return;
      if (found.matched > matchedWords) {
        best = [];
        count = 0;
      }
      matchedWords = found.matched;
      count += 1;
      const snippet = snippetFrom(body, query);
      best.push({ path, filePath, title: title && copied(title), rank: found.rank, snippet });
      if (best.length >= 2 * maxResults) keepBest();
    };

    let unreadableFiles = 0;
    let tooLargeFiles = 0;
    let stopped = walk.stopped !== null;
    let next = 0;
    search: while (next < ordered.length) {
      const batch = ordered.slice(next, next + FILES_AT_ONCE);
      const contents = await stop.orStop(
        readInOrder(rootPath, batch, async ({ filePath }): Promise<SearchedFile> => {
          const isText = mediaInfoFor(posix.basename(filePath)).text;
          if (stop.signal.aborted || !isText) return { kind: "not-text" };
          return readSearchedFile(rootPath, filePath, { open: openNestFile });
        }),
      );
      for (const [index, candidate] of batch.entries()) {
        // Matching blocks the event loop. Yield before each file so the timer can fire.
        await nextTurn();
        const file = contents?.[index];
        if (!file || stop.signal.aborted) {
          stopped = true;
          break search;
        }
        if (file.kind === "unreadable") unreadableFiles += 1;
        if (file.kind === "too-large") tooLargeFiles += 1;
        await add(candidate, file.kind === "text" ? file.text : "");
        next += 1;
      }
    }
    // When time runs out, briefly check the remaining matching paths without opening files.
    const pathsUntil = performance.now() + PATHS_AFTER_STOP_MS;
    for (const [index, candidate] of byPriority[0].slice(next).entries()) {
      if (index % PATHS_AT_ONCE === 0) await nextTurn();
      if (signal?.aborted || performance.now() > pathsUntil) break;
      await add(candidate, "");
    }

    keepBest();
    return {
      items: best,
      count,
      matchedWords,
      words: query.words.length,
      unreadableFolders: walk.unreadable,
      unreadableFiles,
      tooLargeFiles,
      cutBy: stopped
        ? stop.signal.aborted
          ? stop.reason()
          : "entries"
        : count > maxResults
          ? "results"
          : null,
    };
  } finally {
    stop.clear();
  }
}

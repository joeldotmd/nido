import { posix } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { readInOrder } from "./entry-reads.js";
import { openNestFile } from "./file-bytes.js";
import type { FileSearchCut } from "./file-search.js";
import { walkFiles, type WalkFilesOptions } from "./file-walk.js";
import {
  foldedMatcher,
  matchesOnlyAtStart,
  SearchedText,
  type FoldedMatcher,
} from "./folded-words.js";
import { compareNames } from "./item-sort.js";
import { isCollectionFolder, type CollectionFolders } from "./listing.js";
import { MOST_COUNTED, SearchedTexts, type TextWords } from "./match-score.js";
import { mediaInfoFor } from "./media-types.js";
import { folded } from "./name-search.js";
import { titleFromName } from "./page-title.js";
import { stopAfter } from "./search-stop.js";
import { readSearchedFile, type SearchedFile } from "./text-search-read.js";
import { textParts, type TextParts } from "./text-parts.js";
import { lookUpInIndex, unchangedTexts } from "./word-index/known-texts.js";
import type { IndexedFile } from "./word-index/lookup.js";

export type RankedSearchOptions = Pick<
  WalkFilesOptions,
  "hidden" | "git" | "signal" | "maxEntries"
> & {
  /** Recognize pages and Collection items only inside a Nest. */
  inNest: boolean;
  /** Without an index, search reads the files directly. */
  indexPath?: string;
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

type Candidate = Pick<RankedItem, "path" | "filePath"> & { kind: "page" | "markdown" | "file" };

/** Titles and tags are among the properties. */
const PROPERTIES_WEIGHT = 2;

type SearchedParts = { properties: SearchedText; body: SearchedText };

type QueryWord = { matcher: FoldedMatcher; count: (parts: SearchedParts) => number };

type Query = {
  /** The phrase preserves word order and repetitions. */
  folded: { words: string[]; phrase: string[] };
  words: QueryWord[];
  /** Prefer the longest matching word when the phrase is absent. */
  longestFirst: FoldedMatcher[];
  phrase: FoldedMatcher;
  exactly: FoldedMatcher;
};

const weighed = ({ properties, body }: { properties: number; body: number }) =>
  Math.min(properties, MOST_COUNTED) * PROPERTIES_WEIGHT + Math.min(body, MOST_COUNTED);

function queryWord(word: string): QueryWord {
  const atWordStart = matchesOnlyAtStart(word);
  const matcher = foldedMatcher([word], { atWordStart });
  // Short prefixes are common, so count each just once per file.
  const count = ({ properties, body }: SearchedParts) =>
    atWordStart
      ? Number(matcher.isIn(properties) || matcher.isIn(body))
      : weighed({
          properties: matcher.count(properties, MOST_COUNTED),
          body: matcher.count(body, MOST_COUNTED),
        });
  return { matcher, count };
}

/** Returns null when the query has no words. */
function parseQuery(query: string): Query | null {
  const all = query.split(/\s+/u).filter((word) => word !== "");
  const [first, ...more] = all;
  if (first === undefined) return null;
  const words = [...new Map(all.map((word) => [folded(word), queryWord(word)])).entries()];
  const longest = [...words].sort(([a], [b]) => b.length - a.length);
  return {
    folded: { words: words.map(([word]) => word), phrase: all.map(folded) },
    words: words.map(([, word]) => word),
    longestFirst: longest.map(([, { matcher }]) => matcher),
    // A single word can match inside another word, as in `button` and `ToggleButton`.
    phrase:
      more.length === 0 ? queryWord(first).matcher : foldedMatcher(all, { atWordStart: true }),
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

type TextFacts = TextWords & {
  hasPhrase: () => boolean;
  /** Defer counting until we know the file matches. */
  counts: () => number[];
};

/** Read snippets from indexed files only after applying the result limit. */
type Found = Omit<RankedItem, "snippet"> & {
  snippet: string | null;
  counts: number[];
  length: number;
};

function partsOf({ kind }: Candidate, text: string): TextParts {
  return kind === "file" ? { title: null, properties: "", body: text } : textParts(text);
}

/** Possible multiword matches go to direct search to check the separators. */
function indexedFactsOf(query: Query, { counts, length }: IndexedFile): TextFacts {
  const has = counts.map(({ properties, body }) => properties + body > 0);
  return {
    has,
    length: length ?? 0,
    hasPhrase: () => query.folded.phrase.length === 1 && has[0] === true,
    counts: () => counts.map(weighed),
  };
}

function factsOf(query: Query, parts: SearchedParts): TextFacts {
  const isIn = (matcher: FoldedMatcher) =>
    matcher.isIn(parts.body) || matcher.isIn(parts.properties);
  return {
    has: query.words.map(({ matcher }) => isIn(matcher)),
    length: parts.properties.original.length + parts.body.original.length,
    hasPhrase: () => isIn(query.phrase),
    counts: () => query.words.map(({ count }) => count(parts)),
  };
}

function rankOf(query: Query, itemPath: string, itemTitle: string | null, text: TextFacts) {
  const itemName = posix.basename(itemPath);
  const path = new SearchedText(itemPath);
  const name = new SearchedText(itemName);
  const stem = new SearchedText(posix.basename(itemName, posix.extname(itemName)));
  const title = new SearchedText(itemTitle ?? "");
  const has = (texts: SearchedText[], matcher: FoldedMatcher) =>
    texts.some((searched) => matcher.isIn(searched));
  const present = query.words
    .map(({ matcher }, index) => {
      const inName = has([name, title], matcher);
      const inPath = inName || has([path], matcher);
      return { inName, inPath, isPresent: inPath || text.has[index] === true };
    })
    .filter(({ isPresent }) => isPresent);
  if (present.length === 0) return null;
  const all = present.length === query.words.length;
  let rank: Rank;
  if (all && has([name, stem, title], query.exactly)) rank = "same-name";
  else if (all && has([name, title], query.phrase)) rank = "phrase-in-name";
  else if (all && has([path], query.phrase)) rank = "phrase-in-path";
  else if (all && text.hasPhrase()) rank = "phrase-in-text";
  else if (present.every(({ inName }) => inName)) rank = "words-in-name";
  else if (present.every(({ inPath }) => inPath)) rank = "words-in-path";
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
 * Uses the index for unchanged files when it can confirm or rule out a match.
 * Reads the rest in priority order in case time runs out. Snippets always come from files.
 */
export async function searchRanked(
  rootPath: string,
  queryText: string,
  { inNest, indexPath, maxResults, maxTimeMs, signal, ...walkOptions }: RankedSearchOptions,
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
      query.words.some(({ matcher }) => matcher.isIn(new SearchedText(path)));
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
    const titleOf = async ({ path, kind }: Candidate, title: string | null) => {
      if (kind === "file") return null;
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
    const texts = new SearchedTexts(query.words.length);
    let matchedWords = 0;
    // BM25 needs statistics from every text before we can apply the result limit.
    let results: Found[] = [];
    const add = async (
      candidate: Candidate,
      facts: TextFacts,
      { title: ownTitle, body }: { title: string | null; body: SearchedText | null },
    ) => {
      const { path, filePath } = candidate;
      // Skip the Collection lookup for obvious misses to avoid an extra read.
      const inTitle = () => {
        const searched = new SearchedText(ownTitle ?? "");
        return query.words.some(({ matcher }) => matcher.isIn(searched));
      };
      if (!facts.has.includes(true) && !inPath(candidate) && !inTitle()) return;
      const title = await titleOf(candidate, ownTitle);
      const found = rankOf(query, path, title, facts);
      if (!found || found.matched < matchedWords) return;
      if (found.matched > matchedWords) results = [];
      matchedWords = found.matched;
      results.push({
        path,
        filePath,
        title: title && copied(title),
        rank: found.rank,
        snippet: body && snippetFrom(body, query),
        counts: facts.counts(),
        length: facts.length,
      });
    };
    const addText = async (candidate: Candidate, text: string | null) => {
      const { title, properties, body } = partsOf(candidate, text ?? "");
      const parts = { properties: new SearchedText(properties), body: new SearchedText(body) };
      const facts = factsOf(query, parts);
      if (text !== null) texts.add(facts);
      await add(candidate, facts, { title, body: parts.body });
    };
    const readFile = async ({ filePath }: Pick<Candidate, "filePath">): Promise<SearchedFile> => {
      const isText = mediaInfoFor(posix.basename(filePath)).text;
      if (stop.signal.aborted || !isText) return { kind: "not-text" };
      return readSearchedFile(rootPath, filePath, { open: openNestFile });
    };

    // Outside a Nest, search treats Markdown frontmatter as body text.
    const lookup =
      inNest && indexPath !== undefined
        ? await stop.orStop(lookUpInIndex(indexPath, query.folded, stop.signal))
        : null;
    // Save each batch of matches before the next batch can time out.
    let unknown: Candidate[] = lookup ? [] : ordered;
    for (let from = 0; lookup && from < ordered.length; from += PATHS_AT_ONCE) {
      const batch = ordered.slice(from, from + PATHS_AT_ONCE);
      const paths = batch.map(({ filePath }) => filePath);
      const known = await stop.orStop(unchangedTexts(lookup, rootPath, paths, stop.signal));
      if (!known || stop.signal.aborted) {
        // We can still match paths after a timeout. Keep them in search order.
        unknown = [...unknown, ...ordered.slice(from)];
        break;
      }
      for (const [index, candidate] of batch.entries()) {
        const file = known[index];
        if (!file) {
          unknown.push(candidate);
          continue;
        }
        const facts = indexedFactsOf(query, file);
        // Including binary files would change the average text length and the scores.
        if (file.length !== null) texts.add(facts);
        await add(candidate, facts, { title: file.title, body: null });
      }
      await nextTurn();
    }

    let unreadableFiles = 0;
    let tooLargeFiles = 0;
    let stopped = walk.stopped !== null;
    let next = 0;
    search: while (next < unknown.length) {
      const batch = unknown.slice(next, next + FILES_AT_ONCE);
      const contents = await stop.orStop(readInOrder(rootPath, batch, readFile));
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
        await addText(candidate, file.kind === "text" ? file.text : null);
        next += 1;
      }
    }
    // When time runs out, briefly check the remaining matching paths without opening files.
    const pathsUntil = performance.now() + PATHS_AFTER_STOP_MS;
    for (const [index, candidate] of unknown.slice(next).entries()) {
      if (index % PATHS_AT_ONCE === 0) await nextTurn();
      // Path matches come first, so we can stop at the first path that doesn't match.
      if (signal?.aborted || performance.now() > pathsUntil || !inPath(candidate)) break;
      await addText(candidate, null);
    }

    const best = results
      .map(({ counts, length, ...item }) => ({ item, score: texts.score(counts, length) }))
      .sort(
        (a, b) =>
          RANKS.indexOf(a.item.rank) - RANKS.indexOf(b.item.rank) ||
          b.score - a.score ||
          compareRanked(a.item, b.item),
      )
      .slice(0, maxResults)
      .map(({ item }) => item);
    const items: RankedItem[] = [];
    for (let from = 0; from < best.length; from += FILES_AT_ONCE) {
      const batch = best.slice(from, from + FILES_AT_ONCE);
      const contents = await stop.orStop(
        readInOrder(rootPath, batch, async (item) =>
          item.snippet === null ? readFile(item) : null,
        ),
      );
      for (const [index, item] of batch.entries()) {
        const file = contents?.[index];
        const text = file?.kind === "text" ? file.text : "";
        const { body } = partsOf(candidateFor(item.filePath, inNest), text);
        items.push({
          ...item,
          snippet: item.snippet ?? snippetFrom(new SearchedText(body), query),
        });
      }
      await nextTurn();
    }
    stopped ||= stop.signal.aborted;

    return {
      items,
      count: results.length,
      matchedWords,
      words: query.words.length,
      unreadableFolders: walk.unreadable,
      unreadableFiles,
      tooLargeFiles,
      cutBy: stopped
        ? stop.signal.aborted
          ? stop.reason()
          : "entries"
        : results.length > maxResults
          ? "results"
          : null,
    };
  } finally {
    stop.clear();
  }
}

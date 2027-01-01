import { posix } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { readInOrder } from "./entry-reads.js";
import { expressionMatcher, needsLineBreak, type ExpressionProblem } from "./expression-match.js";
import { ExpressionProcessError, ExpressionRunner } from "./expression-runner.js";
import { openNestFile } from "./file-bytes.js";
import { walkFiles, type WalkFilesOptions } from "./file-walk.js";
import {
  LineMatcher,
  type FoundLine,
  type MatchedText,
  type MatchingLinesOptions,
} from "./matching-lines.js";
import { namedDotfiles, pathFilter, type PathFilter, type PatternProblem } from "./path-pattern.js";
import { stopAfter } from "./search-stop.js";
import { plainTextMatcher } from "./text-match.js";
import {
  filesWithoutText,
  type FileWithoutText,
  type WordIndexPlace,
} from "./word-index/known-texts.js";
import { readSearchedFile, type OpenSearchedFile, type SearchedFile } from "./text-search-read.js";

export type TextQuery = {
  text: string;
  /** Interpret `text` as a regular expression. */
  regex?: boolean;
  /** By default, both modes ignore case. Plain text also ignores accents, like name search. */
  caseSensitive?: boolean;
};

/** All input paths are relative to the root. */
export type TextSearchFiles =
  | ({ folder: string } & Pick<WalkFilesOptions, "hidden" | "git" | "ignoredPaths" | "maxEntries">)
  /** A Page folder refers to its `page.md` file. */
  | { paths: readonly string[] };

export type TextSearchOptions = MatchingLinesOptions & {
  /** Match paths relative to the folder being searched. Name dotfiles to bypass `hideDotfiles`. */
  include?: readonly string[];
  /** Exclude matching paths and all descendants of matching folders. */
  exclude?: readonly string[];
  /** Apply case sensitivity to both `include` and `exclude` patterns. */
  pathCaseSensitive?: boolean;
  /** Only files with matches count toward this limit. */
  maxFiles?: number;
  maxTimeMs?: number;
  signal?: AbortSignal;
  openFile?: OpenSearchedFile;
  /** Plain text search skips unchanged files that this index rules out. */
  index?: WordIndexPlace;
  /** Path to Bun for regular expression searches. Defaults to the current executable. */
  bunPath?: string;
};

/**
 * Results may be incomplete if the folder scan reached its entry limit (`entries`)
 * or the engine gave up on a line (`expression`). If the child process fails to start or
 * exits early, the summary reports `expression-unavailable`.
 */
export type TextSearchCut =
  | "signal"
  | "time"
  | "matches"
  | "matches-per-file"
  | "files"
  | "entries"
  | "expression"
  | "expression-unavailable";

export type FoundFile = {
  kind: "file";
  /** Path relative to the root. For a Page folder, this points to `page.md`. */
  path: string;
  /** Each line appears once, in file order. Gaps in line numbers indicate omitted lines. */
  lines: FoundLine[];
  /** True if the search omitted matching lines from this file. */
  cut: boolean;
};

export type TextSearchSummary = {
  kind: "summary";
  searchedFiles: number;
  matchedFiles: number;
  /** Counts matching lines only, excluding context. */
  matches: number;
  notTextFiles: number;
  tooLarge: { path: string; size: number }[];
  unreadable: { path: string; reason: string }[];
  unreadableFolders: number;
  /** Empty if the search finished without cutting any results short. */
  cutBy: TextSearchCut[];
  /** Details for logging when a regular expression can't run. */
  detail?: string;
};

export type TextQueryProblem = "empty" | "line-break" | ExpressionProblem;

const TEXT_QUERY_REASONS: Record<TextQueryProblem, string | null> = {
  empty: "enter some text",
  "line-break": "matches can't include line breaks",
  "unclosed-parenthesis": 'it has a "(" without its ")"',
  "unopened-parenthesis": 'it has a ")" without its "("',
  "unclosed-bracket": 'it has a "[" without its "]"',
  "trailing-backslash": "the last `\\` needs a character after it",
  other: null,
};

/** Returns null if we can't identify why the engine rejected the regular expression. */
export const textQueryReason = (problem: TextQueryProblem) => TEXT_QUERY_REASONS[problem];

export type TextSearch =
  /** Yields each matching file as soon as it's found, followed by a final summary. */
  | { status: "ready"; results: AsyncGenerator<FoundFile | TextSearchSummary, void> }
  /** Use the engine's original message in `detail` for logging. */
  | { status: "invalid-text"; problem: TextQueryProblem; detail?: string }
  | { status: "invalid-pattern"; pattern: string; problem: PatternProblem };

const NO_MATCH: Promise<MatchedText> = Promise.resolve({
  lines: [],
  matches: 0,
  limit: null,
  gaveUp: false,
});

/** Limit how much we read ahead because each file can contain up to 2 MB. */
const FILES_AT_ONCE = 16;

/** Callers can queue several texts at once. Results arrive in the same order. */
type Matcher = { match: (text: string) => Promise<MatchedText>; end: () => void };

const LEAST = {
  before: 0,
  after: 0,
  maxMatches: 1,
  maxMatchesPerFile: 1,
  maxFiles: 1,
  maxTimeMs: 1,
  // Allow at least one character between two ellipses.
  maxLineLength: 3,
} as const;

function checkLimits(options: TextSearchOptions): void {
  for (const [name, least] of Object.entries(LEAST)) {
    const value: unknown = Reflect.get(options, name);
    if (value === undefined || (Number.isSafeInteger(value) && Number(value) >= least)) continue;
    throw new RangeError(
      `Unable to search. ${name} must be a whole number of at least ${least}. Received ${value}.`,
    );
  }
}

/** Callers can reject an invalid query before listing files. */
export function textQueryProblem({
  text,
  regex,
  caseSensitive = false,
}: TextQuery): { problem: TextQueryProblem; detail?: string } | null {
  if (text === "") return { problem: "empty" };
  // Matches can't span lines.
  if (/[\r\n]/u.test(text)) return { problem: "line-break" };
  if (!regex) return null;
  const expression = expressionMatcher(text, caseSensitive);
  if (expression.status === "invalid") {
    return { problem: expression.problem, detail: expression.detail };
  }
  return needsLineBreak(text) ? { problem: "line-break" } : null;
}

function matcherFor(query: TextQuery, options: TextSearchOptions): Matcher {
  const { text, regex, caseSensitive = false } = query;
  const { before, after, maxMatches, maxMatchesPerFile, maxLineLength } = options;
  const lineOptions = { before, after, maxMatches, maxMatchesPerFile, maxLineLength };
  if (regex) {
    const input = { source: text, caseSensitive, options: lineOptions };
    return new ExpressionRunner(input, options.bunPath);
  }
  const lines = new LineMatcher(plainTextMatcher(text, caseSensitive), lineOptions);
  let last: Promise<unknown> = Promise.resolve();
  const match = (content: string) => {
    // Plain text matching is synchronous. Yield before each file so other work can run.
    const found = last.then(() => nextTurn()).then(() => lines.match(content));
    last = found;
    return found;
  };
  return { match, end: () => undefined };
}

/**
 * Searches a Nest or any other folder line by line without writing to disk. The search
 * skips binary files and files over 2 MB. The caller sets the result limits.
 *
 * Read `results` to the end or call `return()`, as `for await` does on `break`.
 * Otherwise, an unfinished regular expression search keeps its child process until
 * a signal or time limit stops it.
 */
export function searchText(
  rootPath: string,
  files: TextSearchFiles,
  query: TextQuery,
  options: TextSearchOptions = {},
): TextSearch {
  checkLimits(options);
  const invalid = textQueryProblem(query);
  if (invalid) return { status: "invalid-text", ...invalid };
  const { include, exclude, pathCaseSensitive: caseSensitive = false } = options;
  const filter = pathFilter({ include, exclude, caseSensitive });
  if (filter.status === "invalid") return { ...filter, status: "invalid-pattern" };
  return { status: "ready", results: search(rootPath, files, query, options, filter) };
}

type ReadyPathFilter = Extract<PathFilter, { status: "ready" }>;

async function* search(
  rootPath: string,
  files: TextSearchFiles,
  query: TextQuery,
  options: TextSearchOptions,
  { matches: wanted, excludes }: Pick<ReadyPathFilter, "matches" | "excludes">,
): AsyncGenerator<FoundFile | TextSearchSummary, void> {
  const { maxFiles = Infinity, openFile = openNestFile } = options;
  const { include = [], pathCaseSensitive: caseSensitive = false } = options;
  const summary: TextSearchSummary = {
    kind: "summary",
    searchedFiles: 0,
    matchedFiles: 0,
    matches: 0,
    notTextFiles: 0,
    tooLarge: [],
    unreadable: [],
    unreadableFolders: 0,
    cutBy: [],
  };
  const cutBy = new Set<TextSearchCut>();
  const stop = stopAfter(options);
  let matcher: Matcher | undefined;
  try {
    let paths: string[];
    let wantedPath: typeof wanted | undefined = wanted;
    if ("folder" in files) {
      const { folder, ...walkOptions } = files;
      const walk = await stop.orStop(
        walkFiles(rootPath, folder, {
          ...walkOptions,
          namedDotfiles: namedDotfiles(include, { caseSensitive }),
          skip: excludes,
          signal: stop.signal,
        }),
      );
      if (!walk) cutBy.add(stop.reason());
      if (walk?.stopped === "limit") cutBy.add("entries");
      summary.unreadableFolders = walk?.unreadable ?? 0;
      paths = (walk?.entries ?? [])
        .filter(({ kind, path }) => kind === "file" && wanted(path))
        .map(({ path }) => posix.join(folder, path));
      wantedPath = undefined;
    } else {
      paths = [...files.paths];
    }

    const seen = new Set<string>();
    const { index } = options;
    const withoutText =
      index && !query.regex
        ? await stop.orStop(filesWithoutText(index, rootPath, query.text, stop.signal))
        : null;
    const read = async (path: string): Promise<SearchedFile | FileWithoutText> => {
      if (stop.signal.aborted) return { kind: "left-out" };
      const known = await withoutText?.(path);
      if (known?.kind === "no-match" && wantedPath?.(known.path) === false) {
        return { kind: "left-out" };
      }
      return known ?? readSearchedFile(rootPath, path, { open: openFile, wanted: wantedPath });
    };

    const matching = matcherFor(query, options);
    matcher = matching;
    // If the caller stops reading, the generator may never reach `finally`.
    stop.signal.addEventListener("abort", () => matching.end(), { once: true });
    try {
      search: for (let from = 0; from < paths.length; from += FILES_AT_ONCE) {
        const batch = paths.slice(from, from + FILES_AT_ONCE);
        const contents = await stop.orStop(readInOrder(rootPath, batch, read));
        if (!contents) {
          cutBy.add(stop.reason());
          break;
        }
        const texts: { path: string; match: Promise<MatchedText> }[] = [];
        for (const file of contents) {
          if (file.kind === "left-out") continue;
          if (file.kind === "not-text") {
            summary.notTextFiles += 1;
            continue;
          }
          const { path } = file;
          // A path list can include both a Page folder and its `page.md` file.
          if (seen.has(path)) continue;
          seen.add(path);
          if (file.kind === "too-large") summary.tooLarge.push({ path, size: file.size });
          else if (file.kind === "unreadable")
            summary.unreadable.push({ path, reason: file.reason });
          // Preserve the file order so an early stop doesn't inflate the file count.
          else if (file.kind === "no-match") texts.push({ path, match: NO_MATCH });
          else {
            const match = matcher.match(file.text);
            // Handle rejections even if the search stops before we await this match.
            match.catch(() => undefined);
            texts.push({ path, match });
          }
        }
        for (const { path, match } of texts) {
          const found = await stop.orStop(match);
          if (!found) {
            cutBy.add(stop.reason());
            break search;
          }
          summary.searchedFiles += 1;
          if (found.gaveUp) cutBy.add("expression");
          const { lines, matches, limit } = found;
          if (matches > 0 && summary.matchedFiles === maxFiles) {
            cutBy.add("files");
            break search;
          }
          if (limit) cutBy.add(limit);
          if (matches > 0) {
            summary.matchedFiles += 1;
            summary.matches += matches;
            yield { kind: "file", path, lines, cut: limit !== null };
          }
          if (limit === "matches") break search;
        }
      }
    } catch (error) {
      if (!(error instanceof ExpressionProcessError)) throw error;
      cutBy.add("expression-unavailable");
      summary.detail = error.message;
    }
    // End the child process now. If the caller stops at the summary, `finally` may never run.
    matching.end();
    summary.cutBy = [...cutBy];
    yield summary;
  } finally {
    matcher?.end();
    stop.clear();
  }
}

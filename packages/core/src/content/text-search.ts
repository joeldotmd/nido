import { posix } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { readInOrder } from "./entry-reads.js";
import { expressionMatcher, needsLineBreak, type ExpressionProblem } from "./expression-match.js";
import { ExpressionProcessError, ExpressionRunner } from "./expression-runner.js";
import { openNestFile } from "./file-bytes.js";
import { walkFiles, type WalkFilesOptions } from "./file-walk.js";
import { pathAndAncestors } from "./hidden-rules.js";
import {
  LineMatcher,
  type FoundLine,
  type MatchedText,
  type MatchingLinesOptions,
} from "./matching-lines.js";
import { pathPattern, type PatternProblem } from "./path-pattern.js";
import { plainTextMatcher } from "./text-match.js";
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
  /** Match paths relative to the folder being searched. */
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

export type TextSearch =
  /** Yields each matching file as soon as it's found, followed by a final summary. */
  | { status: "ready"; results: AsyncGenerator<FoundFile | TextSearchSummary, void> }
  /** Use the engine's original message in `detail` for logging. */
  | { status: "invalid-text"; problem: TextQueryProblem; detail?: string }
  | { status: "invalid-pattern"; pattern: string; problem: PatternProblem };

/** Limit how much we read ahead because each file can contain up to 2 MB. */
const FILES_AT_ONCE = 16;

type PathFilter = (path: string) => boolean;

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

/** Timers with longer delays fire immediately. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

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

function pathFilter({
  include = [],
  exclude = [],
  pathCaseSensitive: caseSensitive = false,
}: TextSearchOptions):
  { status: "ready"; wanted: PathFilter } | (TextSearch & { status: "invalid-pattern" }) {
  const included: PathFilter[] = [];
  const excluded: PathFilter[] = [];
  for (const [patterns, filters] of [
    [include, included],
    [exclude, excluded],
  ] as const) {
    for (const pattern of patterns) {
      const parsed = pathPattern(pattern, { caseSensitive });
      if (parsed.status === "invalid") {
        return { status: "invalid-pattern", pattern, problem: parsed.problem };
      }
      filters.push(parsed.matches);
    }
  }
  const wanted = (path: string) =>
    (included.length === 0 || included.some((matches) => matches(path))) &&
    (excluded.length === 0 ||
      !pathAndAncestors(path.split("/")).some((part) => excluded.some((matches) => matches(part))));
  return { status: "ready", wanted };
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

function stopAfter({ signal, maxTimeMs }: TextSearchOptions) {
  const timeUp = new AbortController();
  const timer =
    maxTimeMs === undefined
      ? undefined
      : setTimeout(() => timeUp.abort(), Math.min(maxTimeMs, LONGEST_TIMER_MS));
  const stop = signal ? AbortSignal.any([signal, timeUp.signal]) : timeUp.signal;
  return {
    signal: stop,
    /**
     * Resolves to null when the search stops, even if `work` never settles. Without cleanup
     * after each call, the signal would keep every file's text in memory until the search ends.
     */
    orStop: <T>(work: Promise<T>): Promise<T | null> =>
      new Promise((resolve, reject) => {
        const onStop = () => resolve(null);
        if (stop.aborted) onStop();
        else stop.addEventListener("abort", onStop, { once: true });
        work.then(resolve, reject).finally(() => stop.removeEventListener("abort", onStop));
      }),
    reason: (): TextSearchCut => (signal?.aborted ? "signal" : "time"),
    clear: () => clearTimeout(timer),
  };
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
  const filter = pathFilter(options);
  if (filter.status === "invalid-pattern") return filter;
  return { status: "ready", results: search(rootPath, files, query, options, filter.wanted) };
}

async function* search(
  rootPath: string,
  files: TextSearchFiles,
  query: TextQuery,
  options: TextSearchOptions,
  wanted: PathFilter,
): AsyncGenerator<FoundFile | TextSearchSummary, void> {
  const { maxFiles = Infinity, openFile = openNestFile } = options;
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
    let wantedPath: PathFilter | undefined = wanted;
    if ("folder" in files) {
      const { folder, ...walkOptions } = files;
      const walk = await stop.orStop(
        walkFiles(rootPath, folder, { ...walkOptions, signal: stop.signal }),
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
    const read = async (path: string): Promise<SearchedFile> =>
      stop.signal.aborted
        ? { kind: "left-out" }
        : readSearchedFile(rootPath, path, { open: openFile, wanted: wantedPath });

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

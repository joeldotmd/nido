import { textLines } from "./text-lines.js";

/** The range includes `start` and excludes `end`. */
export type MatchRange = { start: number; end: number };

export type TextMatcher = {
  /** Checks the whole text quickly. A false result rules out a match on any line. */
  mayMatch: (text: string) => boolean;
  /**
   * Returns null if the line has no matches. Each later match must start no more than
   * `within` characters after the start of the first match.
   */
  find: (line: string, within: number) => MatchRange[] | null;
  /** The engine can stop searching a line without reporting an error. */
  canGiveUp?: boolean;
};

export type MatchingLinesOptions = {
  /** Number of context lines to include before and after each matching line. */
  before?: number;
  after?: number;
  /** Maximum number of matching lines across all files. */
  maxMatches?: number;
  /** Maximum number of matching lines in each file. */
  maxMatchesPerFile?: number;
  /** Maximum line length in characters. Longer lines show the text around the first match. */
  maxLineLength?: number;
};

export type FoundLine = {
  /** Line numbers start at 1, as in `readLines`. */
  line: number;
  /** Line endings are omitted. An ellipsis (…) marks each end where text was cut. */
  text: string;
  /**
   * Ranges to highlight in `text`. Context lines have `null` here. An empty array means
   * that the expression matched without consuming any characters.
   */
  matches: MatchRange[] | null;
  /** Add this offset to a position in `text` to find its position in the original line. */
  offset: number;
};

export type MatchedText = {
  lines: FoundLine[];
  /** Number of matching lines, excluding context. */
  matches: number;
  /** Set only when a limit leaves out at least one matching line. */
  limit: "matches" | "matches-per-file" | null;
  /** A slow line may mean the engine gave up without reporting an error. */
  gaveUp: boolean;
};

/** The engine usually takes seconds to give up, but it can stop sooner on faster machines. */
const SLOW_LINE_MS = 250;

/** Reusing the matcher across files applies `maxMatches` to the whole search. */
export class LineMatcher {
  readonly #matcher: TextMatcher;
  readonly #options: MatchingLinesOptions;
  #remaining: number;

  constructor(matcher: TextMatcher, options: MatchingLinesOptions) {
    this.#matcher = matcher;
    this.#options = options;
    this.#remaining = options.maxMatches ?? Infinity;
  }

  match(text: string): MatchedText {
    const found: MatchedText = { lines: [], matches: 0, limit: null, gaveUp: false };
    if (!this.#matcher.mayMatch(text)) return found;
    const { before = 0, after = 0, maxLineLength = Infinity } = this.#options;
    const perFile = this.#options.maxMatchesPerFile ?? Infinity;
    const recent: { line: number; content: string }[] = [];
    let afterLeft = 0;
    let line = 0;
    for (const content of textLines(text)) {
      line += 1;
      const started = performance.now();
      const matches = this.#matcher.find(content, maxLineLength);
      if (!matches) {
        const slow = performance.now() - started > SLOW_LINE_MS;
        if (slow && this.#matcher.canGiveUp) found.gaveUp = true;
        if (afterLeft > 0) {
          found.lines.push(shownLine(line, content, null, maxLineLength));
          afterLeft -= 1;
        } else if (before > 0) {
          recent.push({ line, content });
          if (recent.length > before) recent.shift();
        }
        continue;
      }
      if (this.#remaining === 0 || found.matches === perFile) {
        found.limit = this.#remaining === 0 ? "matches" : "matches-per-file";
        break;
      }
      for (const earlier of recent.splice(0)) {
        found.lines.push(shownLine(earlier.line, earlier.content, null, maxLineLength));
      }
      found.lines.push(shownLine(line, content, matches, maxLineLength));
      found.matches += 1;
      this.#remaining -= 1;
      afterLeft = after;
    }
    return found;
  }
}

function shownLine(
  line: number,
  content: string,
  matches: MatchRange[] | null,
  maxLength: number,
): FoundLine {
  if (content.length <= maxLength) return { line, text: content, matches, offset: 0 };
  // Leave room for "…" at both ends.
  const size = Math.max(1, maxLength - 2);
  const first = matches?.[0];
  const spare = first ? Math.max(0, size - (first.end - first.start)) : 0;
  const wanted = first ? first.start - Math.floor(spare / 2) : 0;
  let start = Math.max(0, Math.min(wanted, content.length - size));
  let end = start + size;
  // Keep UTF-16 surrogate pairs intact so the cut doesn't split an emoji.
  if (start > 0 && isSecondHalf(content, start)) start += 1;
  if (end < content.length && isSecondHalf(content, end)) end -= 1;
  const lead = start > 0 ? "…" : "";
  const offset = start - lead.length;
  const inside = (matches ?? [])
    .filter((match) => match.start < end && match.end > start)
    .map((match) => ({
      start: Math.max(match.start, start) - offset,
      end: Math.min(match.end, end) - offset,
    }));
  const text = `${lead}${content.slice(start, end)}${end < content.length ? "…" : ""}`;
  return { line, text, matches: matches && inside, offset };
}

function isSecondHalf(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff;
}

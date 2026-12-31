import { folded } from "./name-search.js";

/** Only scan code points below U+2300 to keep the variant table small. */
const LAST_WITH_ACCENT = 0x2300;

let variants: Map<string, string> | undefined;

/** Group characters by their ASCII form, such as `eEéÉ` for `e`. */
function asciiVariants(): Map<string, string> {
  if (variants) return variants;
  variants = new Map();
  for (let code = 0; code < LAST_WITH_ACCENT; code += 1) {
    const character = String.fromCharCode(code);
    const plain = folded(character);
    if (plain.length !== 1 || plain > "\x7f") continue;
    variants.set(plain, (variants.get(plain) ?? "") + character);
  }
  return variants;
}

const escaped = (characters: string) => characters.replace(/[\\^$.*+?()[\]{}|/-]/gu, "\\$&");

/** Folds the text once and reuses it for every query word. */
export class SearchedText {
  #folded: string | undefined;

  constructor(readonly original: string) {}

  get folded(): string {
    return (this.#folded ??= folded(this.original));
  }
}

export type FoldedMatcher = {
  isIn: (text: SearchedText) => boolean;
  count: (text: SearchedText, most: number) => number;
  /** Returns the range of the first match in the original text, or null if nothing matches. */
  find: (text: SearchedText) => { start: number; end: number } | null;
};

type MatchOptions = {
  whole?: boolean;
  atWordStart?: boolean;
};

const GAP = "[\\s_-]+";

/** Allow matches anywhere in scripts that don't separate words with spaces. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** A leading sign already separates the query from the preceding word. */
export function hasWordStart(word: string): boolean {
  return /^[\p{L}\p{N}]/u.test(word) && !UNSPACED.test(word);
}

/** Requiring a word boundary keeps `ai` from matching `mail`. */
const SHORTEST_INNER_WORD = 3;

/** Signs don't count toward the minimum, so `c++` counts as one letter. */
export function matchesOnlyAtStart(word: string): boolean {
  return (folded(word).match(/[\p{L}\p{N}]/gu)?.length ?? 0) < SHORTEST_INNER_WORD;
}

/** Number of UTF-16 code units to fold at a time when mapping offsets. */
const PIECE = 1024;

/** Returns the range of the original character at offset `at` in the folded text. */
function characterAt(text: string, at: number): { start: number; end: number } {
  let before = 0;
  let start = 0;
  while (start < text.length) {
    let end = start + PIECE;
    // Extend the chunk by one code unit if it would split a surrogate pair.
    if (/[\uDC00-\uDFFF]/u.test(text.charAt(end))) end += 1;
    const length = folded(text.slice(start, end)).length;
    if (before + length > at) break;
    before += length;
    start = end;
  }
  for (const character of text.slice(start, start + PIECE + 1)) {
    before += folded(character).length;
    if (before > at) return { start, end: start + character.length };
    start += character.length;
  }
  return { start: text.length, end: text.length };
}

/**
 * Finds words that follow each other, ignoring case and accents. If the query folds to ASCII,
 * match variants directly to avoid folding every file.
 */
export function foldedMatcher(
  words: readonly string[],
  { whole = false, atWordStart = false }: MatchOptions = {},
): FoldedMatcher {
  const plain = words.map(folded);
  const isAscii = plain.every((word) => /^[\0-\x7f]+$/u.test(word));
  const letters = (word: string) =>
    [...word].map((letter) => `[${escaped((isAscii && asciiVariants().get(letter)) || letter)}]`);
  // An accent can be a character of its own after its letter.
  const [first = [], ...more] = plain.map(letters);
  // Check the boundary only after the first letter matches to avoid a lookbehind at every position.
  if (atWordStart && hasWordStart(plain[0] ?? "")) {
    first[0] = `${first[0]}(?<![\\p{L}\\p{N}]\\p{M}*[^])`;
  }
  const body = [first, ...more].map((word) => word.join("\\p{M}*")).join(`\\p{M}*${GAP}`);
  const all = `${body}\\p{M}*`;
  const expression = new RegExp(whole ? `^${all}$` : all, "gu");
  const searched = (text: SearchedText) => {
    expression.lastIndex = 0;
    return isAscii ? text.original : text.folded;
  };
  return {
    isIn: (text) => expression.test(searched(text)),
    count: (text, most) => {
      const inText = searched(text);
      let count = 0;
      while (count < most && expression.test(inText)) count += 1;
      return count;
    },
    find: (text) => {
      const match = expression.exec(searched(text));
      if (!match) return null;
      const start = match.index;
      const end = start + match[0].length;
      if (isAscii || end === start) return { start, end };
      // Folding can shift offsets. A Korean syllable expands to two or three characters.
      return {
        start: characterAt(text.original, start).start,
        end: characterAt(text.original, end - 1).end,
      };
    },
  };
}

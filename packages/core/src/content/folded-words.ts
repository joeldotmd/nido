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

/** Returns the first match range, or null if nothing matches. */
export type FoldedMatcher = (text: string) => { start: number; end: number } | null;

const GAP = "[\\s_-]+";

/**
 * Finds words that follow each other, ignoring case and accents. If the query folds to ASCII,
 * match variants directly to avoid folding every file.
 */
export function foldedMatcher(
  words: readonly string[],
  { whole = false }: { whole?: boolean } = {},
): FoldedMatcher {
  const plain = words.map(folded);
  const isAscii = plain.every((word) => /^[\0-\x7f]+$/u.test(word));
  const letters = (word: string) =>
    [...word].map((letter) =>
      isAscii ? `[${escaped(asciiVariants().get(letter) ?? letter)}]` : escaped(letter),
    );
  // An accent can be a character of its own after its letter.
  const body = plain.map((word) => letters(word).join("\\p{M}*")).join(`\\p{M}*${GAP}`);
  const all = `${body}\\p{M}*`;
  const expression = new RegExp(whole ? `^${all}$` : all, "u");
  return (text) => {
    // Folding can shift offsets slightly, which is fine for placing a snippet.
    const match = expression.exec(isAscii ? text : folded(text));
    return match && { start: match.index, end: match.index + match[0].length };
  };
}

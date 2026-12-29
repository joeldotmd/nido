import type { MatchRange, TextMatcher } from "./matching-lines.js";
import { folded } from "./name-search.js";

/**
 * Plain text search ignores case and accents by default, just like name search.
 * With `caseSensitive`, every character must match exactly.
 */
export function plainTextMatcher(text: string, caseSensitive: boolean): TextMatcher {
  const wanted = caseSensitive ? "" : folded(text);
  // Match a standalone accent literally because folding would remove it.
  if (wanted === "") {
    return {
      mayMatch: (content) => content.includes(text),
      find: (line, within) => rangesOf(line, text, within, (start, end) => ({ start, end })),
    };
  }
  return {
    mayMatch: (content) => folded(content).includes(wanted),
    find: (line, within) => {
      const plain = folded(line);
      if (!plain.includes(wanted)) return null;
      const positions = foldedPositions(line);
      return rangesOf(plain, wanted, within, (start, end) => {
        const last = positions[end - 1]!;
        // Include any combining accents that follow the last letter of the match.
        let next = end;
        while (positions[next] === last) next += 1;
        return { start: positions[start]!, end: positions[next] ?? line.length };
      });
    },
  };
}

/** Maps each position in the folded line to the start of its original character. */
function foldedPositions(line: string): number[] {
  const positions: number[] = [];
  const lengths = new Map<string, number>();
  let at = 0;
  for (const character of line) {
    // ASCII accounts for most text, and folding never changes its length.
    let length = character < "\u0080" ? 1 : lengths.get(character);
    if (length === undefined) {
      length = folded(character).length;
      lengths.set(character, length);
    }
    for (let count = length; count > 0; count -= 1) positions.push(at);
    at += character.length;
  }
  return positions;
}

function rangesOf(
  line: string,
  wanted: string,
  within: number,
  range: (start: number, end: number) => MatchRange,
): MatchRange[] | null {
  const first = line.indexOf(wanted);
  if (first === -1) return null;
  const ranges: MatchRange[] = [];
  let at = first;
  while (at !== -1 && at - first <= within) {
    ranges.push(range(at, at + wanted.length));
    at = line.indexOf(wanted, at + wanted.length);
  }
  return ranges;
}

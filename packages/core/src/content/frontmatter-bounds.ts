const OPENING = /^---[ \t]*\r?\n/u;
// Searched from the opening's line break, so an empty frontmatter's closing line is found too.
const CLOSING = /\n---[ \t]*(?:\r?\n|$)/u;
const LINE_BREAK = /\r?\n$/u;

export type FrontmatterBounds = {
  /** Where the closing `---` line starts. */
  closingAt: number;
  /** Where the closing line ends, before its line break. */
  closingEnd: number;
  /** Where the body starts, after the closing line's line break. */
  bodyStart: number;
};

/** Where the `---` frontmatter at the start of `text` closes, or null when it has none. */
export function frontmatterBounds(text: string): FrontmatterBounds | null {
  const opening = OPENING.exec(text);
  if (!opening) return null;
  const from = opening[0].length - 1;
  const closing = CLOSING.exec(text.slice(from));
  if (!closing) return null;
  const bodyStart = from + closing.index + closing[0].length;
  return {
    closingAt: from + closing.index + 1,
    closingEnd: bodyStart - (LINE_BREAK.exec(closing[0])?.[0].length ?? 0),
    bodyStart,
  };
}

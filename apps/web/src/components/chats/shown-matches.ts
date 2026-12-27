import { textMatches } from "@nido/chats/client";

const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, div";
/** Skip content outside the message text, including code buttons and screen reader labels. */
const NOT_TEXT = "button, .sr-only, svg, style, script";

export type Piece = { node: Text; from: number };
export type Span = { from: number; to: number };

/** Separate visible blocks with newlines and record each text node’s starting offset. */
function shownText(row: Element): { text: string; pieces: Piece[] } {
  const pieces: Piece[] = [];
  let text = "";
  let block: Element | null = null;
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node instanceof Element && node.matches(NOT_TEXT)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Element && node.tagName === "BR") text += "\n";
    if (!(node instanceof Text)) continue;
    const parent = node.parentElement?.closest(BLOCKS) ?? null;
    if (pieces.length > 0 && parent !== block) text += "\n";
    block = parent;
    pieces.push({ node, from: text.length });
    text += node.data;
  }
  return { text, pieces };
}

const AROUND = 40;
const lettersOnly = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Surrounding letters and digits help distinguish repeated matches in a row. */
export type Beside = { before: string; after: string };

const besides = (text: string, found: readonly { from: number; to: number }[]): Beside[] =>
  found.map(({ from, to }) => ({
    before: lettersOnly(text.slice(Math.max(0, from - AROUND), from)),
    after: lettersOnly(text.slice(to, to + AROUND)),
  }));

function alike(one: Beside, two: Beside): number {
  let after = 0;
  while (after < one.after.length && one.after[after] === two.after[after]) after += 1;
  let before = 0;
  while (before < one.before.length && one.before.at(-1 - before) === two.before.at(-1 - before)) {
    before += 1;
  }
  return 1 + before + after;
}

/**
 * Pair each Markdown match with its index in the visible text's list of matches. Use null for
 * hidden matches, such as those in link addresses. If the counts differ, preserve order and
 * choose the pairs with the highest total score for matching surrounding text.
 */
export function pairMatches(
  written: readonly Beside[],
  shown: readonly Beside[],
): (number | null)[] {
  if (written.length === shown.length) return written.map((_, place) => place);
  // best[w][s] holds the highest total score starting at written[w] and shown[s].
  const best = Array.from({ length: written.length + 1 }, () =>
    new Array<number>(shown.length + 1).fill(0),
  );
  const at = (w: number, s: number) => best[w]?.[s] ?? 0;
  const paired = (w: number, s: number) => {
    const [one, two] = [written[w], shown[s]];
    return one && two ? alike(one, two) + at(w + 1, s + 1) : 0;
  };
  for (let w = written.length - 1; w >= 0; w -= 1) {
    for (let s = shown.length - 1; s >= 0; s -= 1) {
      best[w]![s] = Math.max(paired(w, s), at(w + 1, s), at(w, s + 1));
    }
  }
  const pairs: (number | null)[] = [];
  for (let w = 0, s = 0; w < written.length; w += 1) {
    while (s < shown.length && at(w, s) === at(w, s + 1) && at(w, s) !== paired(w, s)) s += 1;
    if (s < shown.length && at(w, s) === paired(w, s)) {
      pairs.push(s);
      s += 1;
    } else pairs.push(null);
  }
  return pairs;
}

/** Check whether the match falls inside the address in Markdown's `[words](address)`. */
const inAddress = (text: string, from: number) =>
  /\]\([^()\n]*$/.test(text.slice(Math.max(0, from - 2_000), from));

/** Return the link text span once per match in each link address in `row`. */
function linksWith(row: Element, pieces: readonly Piece[], words: string): Span[] {
  return [...row.querySelectorAll("a[href]")].flatMap((link) => {
    const own = pieces.filter(({ node }) => link.contains(node));
    const [first, last] = [own[0], own.at(-1)];
    if (!first || !last) return [];
    let address = link.getAttribute("href") ?? "";
    try {
      address = decodeURI(address);
    } catch {
      // If the address has invalid encoding, compare it as written.
    }
    const span = { from: first.from, to: last.from + last.node.length };
    return textMatches(address, words).map(() => span);
  });
}

/**
 * Map each match of `words` in the row's Markdown `text` to a span in `shown`. Use the link text
 * for matches in a link address and null for matches with no visible text.
 */
export function shownMatches(
  row: Element,
  text: string,
  words: string,
): { shown: string; pieces: Piece[]; spans: (Span | null)[] } {
  const written = textMatches(text, words);
  const { text: shown, pieces } = shownText(row);
  const seen = written.length === 0 ? [] : textMatches(shown, words);
  // Skip pairwise comparisons when thousands of matches would make the table too large.
  const places =
    written.length !== seen.length && written.length * seen.length > 1_000_000
      ? written.map(() => null)
      : pairMatches(besides(text, written), besides(shown, seen));
  let links: Span[] | null = null;
  const spans = places.map((place, match) => {
    if (place !== null) return seen[place] ?? null;
    if (!inAddress(text, written[match]?.from ?? 0)) return null;
    links ??= linksWith(row, pieces, words);
    return links.shift() ?? null;
  });
  return { shown, pieces, spans };
}

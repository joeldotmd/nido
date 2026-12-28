import { rowMatches, rowWords, textMatches } from "@nido/chats/client";

const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, div";
/** Skip content outside the message text, including code buttons and screen reader labels. */
const NOT_TEXT = "button, .sr-only, svg, style, script";

export type Piece = { node: Text; from: number };
export type Span = { from: number; to: number };
/**
 * `spans` has one entry per service match, with null for hidden text.
 * `ordered` lists each visible span once, from top to bottom.
 */
export type ShownRow = { shown: string; pieces: Piece[]; spans: (Span | null)[]; ordered: Span[] };

/**
 * Separate visible blocks with newlines and record each text node’s starting offset. In a reply,
 * a line break inside a paragraph shows as a space.
 */
function shownText(row: Element, reply: boolean): { text: string; pieces: Piece[] } {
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
    text +=
      reply && !node.parentElement?.closest("pre") ? node.data.replace(/\n/g, " ") : node.data;
  }
  return { text, pieces };
}

/** How many characters to read out on each side of a match. */
const BESIDE = 60;
const AROUND = 80;
/** Sample fewer than `AROUND` characters to allow for punctuation and spaces. */
const LETTERS = 30;
const lettersOnly = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Surrounding letters and digits help distinguish repeated matches in a row. */
export type Beside = { before: string; after: string };

const besides = (text: string, found: readonly { from: number; to: number }[]): Beside[] =>
  found.map(({ from, to }) => ({
    before: lettersOnly(text.slice(Math.max(0, from - AROUND), from)).slice(-LETTERS),
    after: lettersOnly(text.slice(to, to + AROUND)).slice(0, LETTERS),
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
  // Pair matches with identical context from both ends first. A single hidden match
  // would otherwise force us to compare every pair in a long row.
  const same = (one: Beside | undefined, two: Beside | undefined) =>
    one !== undefined && one.before === two?.before && one.after === two.after;
  const shorter = Math.min(written.length, shown.length);
  let head = 0;
  while (head < shorter && same(written[head], shown[head])) head += 1;
  let tail = 0;
  while (tail < shorter - head && same(written.at(-1 - tail), shown.at(-1 - tail))) tail += 1;
  const middle = pairByContext(
    written.slice(head, written.length - tail),
    shown.slice(head, shown.length - tail),
  );
  return [
    ...written.slice(0, head).map((_, place) => place),
    ...middle.map((place) => (place === null ? null : place + head)),
    ...written.slice(written.length - tail).map((_, place) => shown.length - tail + place),
  ];
}

function pairByContext(written: readonly Beside[], shown: readonly Beside[]): (number | null)[] {
  // Skip the table when thousands of matches would make it too large.
  if (written.length * shown.length > 250_000) return written.map(() => null);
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

/** One line of text around the match for screen readers. */
export function wordsAround(text: string, { from, to }: Span): string {
  let [start, end] = [Math.max(0, from - BESIDE), Math.min(text.length, to + BESIDE)];
  // Don't start or end inside a word.
  while (start > 0 && start < from && /\S/.test(text[start - 1] ?? "")) start += 1;
  while (end < text.length && end > to && /\S/.test(text[end] ?? "")) end -= 1;
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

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
    // A bare address is its own link text, so its matches are in the text already.
    const label = own.map(({ node }) => node.data).join("");
    if (label !== "" && address.replace(/\/$/, "").endsWith(label.replace(/\/$/, ""))) return [];
    const span = { from: first.from, to: last.from + last.node.length };
    return textMatches(address, words).map(() => span);
  });
}

/**
 * Map each match of `words` in the row to a span in `shown`. Use the link text for matches in a
 * link address and null for matches with no visible text.
 */
export function shownMatches(
  row: Element,
  item: { kind: string; text: string },
  words: string,
): ShownRow {
  const matches = rowMatches(item, words);
  const { text: shown, pieces } = shownText(row, item.kind === "reply-text");
  if (matches.length === 0) return { shown, pieces, spans: [], ordered: [] };
  const written = matches.flatMap((match) => match.shown ?? []);
  const seen = textMatches(shown, words);
  const places = pairMatches(besides(rowWords(item).text, written), besides(shown, seen));
  const inText = places.map((place) => (place === null ? null : (seen[place] ?? null)));
  const links = written.length < matches.length ? linksWith(row, pieces, words) : [];
  const spans = matches.map((match) => (match.shown ? inText : links).shift() ?? null);
  const once = new Map(spans.flatMap((span) => (span ? [[`${span.from} ${span.to}`, span]] : [])));
  const ordered = [...once.values()].sort((one, two) => one.from - two.from);
  return { shown, pieces, spans, ordered };
}

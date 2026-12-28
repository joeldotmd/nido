import { textMatches } from "./text-match";

type Range = { from: number; to: number };

/** Searchable text and its positions in the original row. */
export type RowWords = {
  /** Text without hidden Markdown markers. */
  text: string;
  /** Maps an offset in `text` to its offset in the original row. */
  placeOf(at: number): number;
  /** Link address ranges in the original row. */
  addresses: readonly Range[];
};

/** A match in the original row. `shown` is its range in `RowWords.text` or null for a link address. */
export type RowMatch = Range & { shown: Range | null };

const asWritten = (text: string): RowWords => ({ text, placeOf: (at) => at, addresses: [] });

const FENCE = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(`{3,}|~{3,})/;
/** A new block ends the preceding paragraph. */
const NEW_BLOCK =
  /^[ \t>]*(?:$|[-*+][ \t]|\d+[.)][ \t]|#{1,6}[ \t]|\||`{3}|~{3}|(?:[-*_=][ \t]*){3,}$)/;
const ALONE = /^[ \t>]*(?:$|#{1,6}[ \t]|\||(?:[-*_=][ \t]*){3,}$)/;
const SIGNS = /\\[!-/:-@[-`{-~]|`+|\*+|_+|~~|!?\[|\]|<(?=https?:\/\/)/g;
/** From a link's `]` to its `)`. The address may hold one level of parentheses. */
const TARGET =
  /\]\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/y;
/** The rest of a bare address in angle brackets, to its `>`. */
const ADDRESS_END = /[^\s<>]*>/y;
const SPACE = /^$|\s/;
const SIGN = /[\p{P}\p{S}]/u;

/** Record hidden markup and link addresses in this paragraph. */
function readParagraph(text: string, { from, to }: Range, cuts: Range[], addresses: Range[]) {
  const cut = (at: number, end: number) => cuts.push({ from: at, to: end });
  const opened: Record<string, { at: number; length: number }[]> = {};
  const brackets: Range[] = [];
  /** Skip repeat scans for backtick runs we know have no closing match. */
  const alone = new Set<number>();
  const signs = new RegExp(SIGNS);
  signs.lastIndex = from;
  for (let sign = signs.exec(text); sign && sign.index < to; sign = signs.exec(text)) {
    const [run] = sign;
    const at = sign.index;
    const end = at + run.length;
    if (run.startsWith("\\")) cut(at, at + 1);
    else if (run.startsWith("`")) {
      if (alone.has(run.length)) continue;
      const ticks = /`+/g;
      ticks.lastIndex = end;
      let close = ticks.exec(text);
      while (close && close.index < to && close[0].length !== run.length) close = ticks.exec(text);
      if (!close || close.index >= to) {
        alone.add(run.length);
        continue;
      }
      cut(at, end);
      cut(close.index, close.index + run.length);
      signs.lastIndex = close.index + run.length;
    } else if (run.endsWith("[")) brackets.push({ from: at, to: end });
    else if (run === "]") {
      const open = brackets.pop();
      TARGET.lastIndex = at;
      const target = open && TARGET.exec(text);
      if (!open || !target) continue;
      cut(open.from, open.to);
      cut(at, at + target[0].length);
      const start = at + target[0].indexOf(target[1] ?? "", 2);
      addresses.push({ from: start, to: start + (target[1]?.length ?? 0) });
      signs.lastIndex = at + target[0].length;
    } else if (run === "<") {
      ADDRESS_END.lastIndex = end;
      const rest = ADDRESS_END.exec(text);
      if (!rest) continue;
      const close = end + rest[0].length - 1;
      cut(at, end);
      cut(close, close + 1);
      signs.lastIndex = close + 1;
    } else {
      // Check surrounding characters before treating bold, italic, or strikethrough markers
      // as formatting. Keep literal symbols in `2 * 3` and `snake_case`.
      const kind = run.charAt(0);
      const [before, after] = [text.charAt(at - 1), end < to ? text.charAt(end) : ""];
      const opens =
        !SPACE.test(after) && (!SIGN.test(after) || SPACE.test(before) || SIGN.test(before));
      const closes =
        !SPACE.test(before) && (!SIGN.test(before) || SPACE.test(after) || SIGN.test(after));
      const inWord = kind === "_" && opens && closes && !SIGN.test(before) && !SIGN.test(after);
      if (inWord) continue;
      const waiting = (opened[kind] ??= []);
      let [start, left] = [at, run.length];
      while (closes && left > 0) {
        const open = waiting.at(-1);
        if (!open) break;
        const paired = Math.min(open.length, left);
        cut(open.at + open.length - paired, open.at + open.length);
        cut(start, start + paired);
        open.length -= paired;
        if (open.length === 0) waiting.pop();
        start += paired;
        left -= paired;
      }
      if (opens && left > 0) waiting.push({ at: start, length: left });
    }
  }
}

/**
 * Scan paragraphs once to strip common inline markup and replace soft breaks with spaces.
 * Keep fenced code as written. If the page renders unusual Markdown differently, Find can
 * still scroll to the row.
 */
function replyWords(text: string): RowWords {
  const cuts: Range[] = [];
  const joins = new Set<number>();
  const addresses: Range[] = [];
  let paragraph = null as Range | null;
  let fence: string | null = null;
  const read = () => {
    if (paragraph) readParagraph(text, paragraph, cuts, addresses);
    paragraph = null;
  };
  for (let at = 0; at < text.length;) {
    const next = text.indexOf("\n", at);
    const end = next === -1 ? text.length : next;
    const line = text.slice(at, end);
    const mark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (mark?.startsWith(fence) && line.trimEnd().endsWith(mark)) fence = null;
    } else if (mark) {
      read();
      fence = mark;
    } else {
      const above = paragraph;
      if (above && !NEW_BLOCK.test(line)) {
        // Two trailing spaces or a backslash mark a hard line break.
        if (!/(?: {2}|\\)$/.test(text.slice(Math.max(above.from, at - 3), at - 1))) {
          joins.add(at - 1);
          const indent = /^[ \t>]*/.exec(line)?.[0].length ?? 0;
          if (indent > 0) cuts.push({ from: at, to: at + indent });
        }
        paragraph = { from: above.from, to: end };
      } else {
        read();
        paragraph = { from: at, to: end };
      }
      if (ALONE.test(line)) read();
    }
    at = end + 1;
  }
  read();
  if (cuts.length === 0 && joins.size === 0) return { ...asWritten(text), addresses };

  cuts.sort((one, two) => one.from - two.from);
  const starts: { at: number; from: number }[] = [];
  let shown = "";
  let from = 0;
  for (const cut of [...cuts, { from: text.length, to: text.length }]) {
    if (cut.from > from) {
      starts.push({ at: shown.length, from });
      shown += text.slice(from, cut.from);
    }
    from = Math.max(from, cut.to);
  }
  const placeOf = (at: number) => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle]?.at ?? 0) <= at) low = middle;
      else high = middle - 1;
    }
    const start = starts[low];
    return start ? start.from + at - start.at : at;
  };
  if (joins.size > 0) {
    shown = shown.replace(/\n/g, (line, at: number) => (joins.has(placeOf(at)) ? " " : line));
  }
  return { text: shown, placeOf, addresses };
}

/** Your messages show as you typed them. Replies are Markdown. */
export const rowWords = (row: { kind: string; text: string }): RowWords =>
  row.kind === "reply-text" ? replyWords(row.text) : asWritten(row.text);

/** Return matches in visible text and link addresses in source order. */
export function rowMatches(row: { kind: string; text: string }, words: string): RowMatch[] {
  const { text, placeOf, addresses } = rowWords(row);
  const matches: RowMatch[] = textMatches(text, words).map((shown) => ({
    from: placeOf(shown.from),
    to: placeOf(shown.to - 1) + 1,
    shown,
  }));
  const inAddresses = addresses.flatMap(({ from, to }) =>
    textMatches(row.text.slice(from, to), words).map((match) => ({
      from: from + match.from,
      to: from + match.to,
      shown: null,
    })),
  );
  if (inAddresses.length === 0) return matches;
  return [...matches, ...inAddresses].sort((one, two) => one.from - two.from);
}

import {
  ChatsLimits,
  type ChatMatch,
  type ChatSearchAnswer,
  type ChatSearchQuery,
} from "../../contract";
import { arrivedRows, isOpenTurn } from "../engine/recover";
import { rowId } from "../index/records";
import type { ChatMoment } from "./timeline-window";

// Removing every combining mark would make distinct letters such as か and が match.
const accents = /[\u0300-\u036f]/g;

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(accents, "")
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("ς", "σ");
}

// Folding Korean Jamo separately prevents NFC from joining them into syllables.
// Search would then miss matches it counted when folding the whole row.
const letters =
  /(?:[\u1100-\u1112][\u1161-\u1175][\u11a8-\u11c2]?|[\uac00-\ud7a3][\u11a8-\u11c2]|\P{M})\p{M}*|\p{M}+/gu;

/**
 * Map each UTF-16 unit in the folded text back to the start of its original letter.
 * The extra entry at the end lets a highlight include trailing accents on the last letter.
 */
function foldWithPlaces(text: string): { folded: string; places: number[] } {
  let folded = "";
  const places: number[] = [];
  for (const { 0: letter, index } of text.matchAll(letters)) {
    const piece = fold(letter);
    folded += piece;
    for (let at = 0; at < piece.length; at += 1) places.push(index);
  }
  places.push(text.length);
  return { folded, places };
}

function countMatches(folded: string, words: string): number {
  let count = 0;
  for (let at = folded.indexOf(words); at !== -1; at = folded.indexOf(words, at + words.length)) {
    count += 1;
  }
  return count;
}

function rowMatches(text: string, words: string): Pick<ChatMatch, "text" | "start" | "length">[] {
  const { folded, places } = foldWithPlaces(text);
  const found: Pick<ChatMatch, "text" | "start" | "length">[] = [];
  for (let at = folded.indexOf(words); at !== -1; at = folded.indexOf(words, at + words.length)) {
    const from = places[at] ?? 0;
    const last = places[at + words.length - 1] ?? from;
    let next = at + words.length;
    while (places[next] === last) next += 1;
    found.push(pieceAround(text, from, places[next] ?? text.length));
  }
  return found;
}

// A short query can match a letter with thousands of combining marks. Cap the entire
// excerpt even if that means showing only part of the match.
const pieceLimit = ChatsLimits.searchTextChars + ChatsLimits.searchChars;

const splitsPair = (text: string, at: number) =>
  at > 0 && /^[\uDC00-\uDFFF]/.test(text.charAt(at)) && /[\uD800-\uDBFF]/.test(text.charAt(at - 1));

function pieceAround(
  text: string,
  from: number,
  to: number,
): Pick<ChatMatch, "text" | "start" | "length"> {
  const side = Math.floor(ChatsLimits.searchTextChars / 2);
  let start = Math.max(0, from - side);
  let end = Math.min(text.length, to + side, start + pieceLimit);
  if (splitsPair(text, start)) start += 1;
  if (splitsPair(text, end)) end -= 1;
  return { text: text.slice(start, end), start: from - start, length: Math.min(to, end) - from };
}

/** Finds literal matches within individual messages and replies, oldest first. */
export function searchChat(
  { transcript, events }: ChatMoment,
  { q, after }: ChatSearchQuery,
): ChatSearchAnswer {
  const words = fold(q);
  const matches: ChatMatch[] = [];
  let total = 0;
  // A query made entirely of accents can pass validation and fold to an empty string.
  if (words === "") return { total, matches };
  for (const turn of transcript.turns) {
    const arrived = isOpenTurn(turn) ? arrivedRows(turn, events) : [];
    // Live events supply only the rows missing from the transcript. Keep steps in the
    // row numbering so each match has the same ID as its timeline item.
    const rows = [...turn.rows, ...arrived];
    for (const [place, row] of rows.entries()) {
      if (row.kind !== "message" && row.kind !== "reply-text") continue;
      // Count every row for the total. Only rows that contribute to this page need
      // a map back to the original text.
      const count = countMatches(fold(row.text), words);
      const before = total;
      total += count;
      if (total <= after || matches.length === ChatsLimits.searchMatches || count === 0) continue;
      const found = rowMatches(row.text, words);
      for (const [nth, match] of found.entries()) {
        if (before + nth < after || matches.length === ChatsLimits.searchMatches) continue;
        const { id: turnId } = turn.record;
        matches.push({ itemId: rowId(turnId, place), turnId, place: nth, ...match });
      }
    }
  }
  return { total, matches };
}

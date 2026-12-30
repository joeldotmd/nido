import {
  ChatsLimits,
  type ChatMatch,
  type ChatSearchAnswer,
  type ChatSearchQuery,
} from "../../contract";
import { rowMatches, rowWords } from "../../client/reply-words";
import { foldText } from "../../client/text-match";
import { arrivedRows, isOpenTurn } from "../engine/recover";
import { rowId } from "../index/records";
import type { ChatMoment } from "./timeline-window";

/** Row text never changes, so later searches can reuse it without parsing Markdown again. */
const folded = new WeakMap<object, string>();

function foldedWords(row: { kind: string; text: string }): string {
  const known = folded.get(row) ?? foldText(rowWords(row).text);
  folded.set(row, known);
  return known;
}

function countMatches(text: string, words: string): number {
  let count = 0;
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + words.length)) {
    count += 1;
  }
  return count;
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
  const words = foldText(q);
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
      const count = countMatches(foldedWords(row), words);
      const before = total;
      total += count;
      if (total <= after || matches.length === ChatsLimits.searchMatches || count === 0) continue;
      const found = rowMatches(row, words);
      for (const [nth, { from, to }] of found.entries()) {
        if (before + nth < after || matches.length === ChatsLimits.searchMatches) continue;
        const { id: turnId } = turn.record;
        matches.push({
          itemId: rowId(turnId, place),
          turnId,
          place: nth,
          ...pieceAround(row.text, from, to),
        });
      }
    }
  }
  return { total, matches };
}

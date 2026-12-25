import { expect, test } from "bun:test";
import { textWidth } from "./text-width.js";

// Each width is how many columns a lined-up table gives the text, read once from a formatter's
// output.
const WIDTHS: [string, number][] = [
  ["abc", 3],
  ["", 0],
  ["\\|", 2],
  ["a<br>b", 6],
  ["名前", 4],
  ["日本語のテキスト", 16],
  ["한국어", 6],
  ["Ａ", 2],
  ["ｱ", 1],
  ["😀", 2],
  ["😀 ok", 5],
  ["👨‍👩‍👧", 2],
  ["🇫🇷", 2],
  ["👍🏽", 2],
  ["🏳️‍🌈", 2],
  ["❤️", 2],
  ["1️⃣", 2],
  ["é", 1],
  ["é", 1],
  ["©", 1],
  ["©️", 2],
  ["☺", 1],
  ["⚠", 1],
  ["✅", 2],
  ["→", 1],
  ["€", 1],
  ["​", 1],
];

test.each(WIDTHS)("%p takes %p columns", (text, width) => {
  expect(textWidth(text)).toBe(width);
});

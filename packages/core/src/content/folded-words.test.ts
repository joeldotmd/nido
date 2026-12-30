import { expect, test } from "bun:test";
import { foldedMatcher } from "./folded-words.js";
import { folded } from "./name-search.js";

const found = (query: string, text: string) => {
  const match = foldedMatcher(query.split(" "))(text);
  return match && text.slice(match.start, match.end);
};

test("matches characters that fold to printable ASCII", () => {
  const missed: string[] = [];
  for (let code = 0x21; code < 0x30000; code += 1) {
    if (code >= 0xd800 && code < 0xe000) continue;
    const character = String.fromCodePoint(code);
    const plain = folded(character);
    if (/^[!-~]+$/u.test(plain) && !foldedMatcher([plain])(character)) missed.push(character);
  }
  expect(missed).toEqual([]);
});

test("ignores case and accents in the query and the text", () => {
  expect(found("resume", "My RÉSUMÉ")).toBe("RÉSUMÉ");
  expect(found("Résumé", "a re\u0301sume\u0301 b")).toBe("re\u0301sume\u0301");
  expect(found("total(", "sum = total(cart)")).toBe("total(");
  expect(found("год", "Новый ГОД")).toBe("ГОД");
  expect(found("beans", "peas")).toBeNull();
});

test("matches words separated by whitespace or hyphens", () => {
  expect(found("apple trees", "Prune apple\n  trees now")).toBe("apple\n  trees");
  expect(found("apple trees", "apple-trees")).toBe("apple-trees");
  expect(found("apple trees", "appletrees")).toBeNull();
  expect(foldedMatcher(["apple"], { whole: true })("apples")).toBeNull();
});

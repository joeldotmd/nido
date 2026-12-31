import { expect, test } from "bun:test";
import { foldedMatcher, matchesOnlyAtStart, SearchedText } from "./folded-words.js";
import { folded } from "./name-search.js";

const found = (query: string, text: string) => {
  const match = foldedMatcher(query.split(" ")).find(new SearchedText(text));
  return match && text.slice(match.start, match.end);
};

test("matches characters that fold to printable ASCII", () => {
  const missed: string[] = [];
  for (let code = 0x21; code < 0x30000; code += 1) {
    if (code >= 0xd800 && code < 0xe000) continue;
    const character = String.fromCodePoint(code);
    const plain = folded(character);
    if (/^[!-~]+$/u.test(plain) && !found(plain, character)) missed.push(character);
  }
  expect(missed).toEqual([]);
});

test("ignores case and accents in the query and the text", () => {
  expect(found("resume", "My RÉSUMÉ")).toBe("RÉSUMÉ");
  expect(found("Résumé", "a re\u0301sume\u0301 b")).toBe("re\u0301sume\u0301");
  expect(found("total(", "sum = total(cart)")).toBe("total(");
  expect(found("год", "Новый ГОД")).toBe("ГОД");
  expect(found("год-2", "ГОД-2")).toBe("ГОД-2");
  expect(found("beans", "peas")).toBeNull();
});

test("matches words separated by whitespace or hyphens", () => {
  expect(found("apple trees", "Prune apple\n  trees now")).toBe("apple\n  trees");
  expect(found("apple trees", "apple-trees")).toBe("apple-trees");
  expect(found("apple trees", "appletrees")).toBeNull();
  const whole = foldedMatcher(["apple"], { whole: true });
  expect(whole.isIn(new SearchedText("apples"))).toBe(false);
});

test("maps matches back to the original text when folding changes its length", () => {
  const korean = "정원에 물을 주었다. ".repeat(300);
  expect(found("사과나무", `${korean}사과나무 아래`)).toBe("사과나무");
  const accents = "\u{1F331} и\u0306 ".repeat(700);
  expect(found("сад", `${accents}САД`)).toBe("САД");
  expect(found("й", `${accents}`)).toBe("и");
});

test("rejects ai in mail but matches 京 in 東京都", () => {
  const starts = (word: string, text: string) =>
    foldedMatcher([word], { atWordStart: true }).isIn(new SearchedText(text));
  expect(starts("ai", "mail")).toBe(false);
  expect(starts("ai", "an AI, air")).toBe(true);
  expect(starts("ai", "snake_ai")).toBe(true);
  expect(starts("ai", "e\u0301ai")).toBe(false);
  expect(starts("го", "много")).toBe(false);
  expect(starts("京", "東京都")).toBe(true);
  expect(starts("+a", "c+a")).toBe(true);
});

test("counts only letters and digits toward word length", () => {
  expect(["ai", "c++", "é", "++"].map(matchesOnlyAtStart)).toEqual([true, true, true, true]);
  expect(["cat", "v1.2.3"].map(matchesOnlyAtStart)).toEqual([false, false]);
});

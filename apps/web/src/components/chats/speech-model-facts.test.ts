import type { SpeechModel } from "@nido/chats/contract";
import { accuracyOf, errorRateOf, languagesFor, speedWords } from "@nido/chats/screens";
import { expect, test } from "vitest";

test("each speed has its own word and line", () => {
  expect(speedWords).toEqual({
    live: { value: "Fast", line: "Displays words as you speak" },
    pauses: { value: "Medium", line: "Displays words at each pause" },
    slow: { value: "Slow", line: "Displays words at each pause, but takes longer" },
  });
});

test("accuracy and error rate add up to 100% or both are omitted", () => {
  const facts = (wordErrorRate: number | null) => {
    const model = { wordErrorRate } as SpeechModel;
    return [accuracyOf(model), errorRateOf(model)];
  };
  expect(facts(6.34)).toEqual(["93.7%", "6.3%"]);
  expect(facts(7.83)).toEqual(["92.2%", "7.8%"]);
  expect(facts(6.25)).toEqual(["93.7%", "6.3%"]);
  expect(facts(0)).toEqual(["100.0%", "0.0%"]);
  expect(facts(null)).toEqual([null, null]);
});

test("lists the browser's language, English, and other widely spoken languages first, then sorts the rest alphabetically", () => {
  const european = ["Bulgarian", "English", "French", "German", "Spanish", "Ukrainian"];
  const world = ["Afrikaans", "Chinese", "English", "Hindi", "Spanish"];
  expect(languagesFor(european, "en-US")).toEqual([
    "English",
    "Spanish",
    "French",
    "Bulgarian",
    "German",
    "Ukrainian",
  ]);
  expect(languagesFor(european, "de-AT").slice(0, 4)).toEqual([
    "German",
    "English",
    "Spanish",
    "Bulgarian",
  ]);
  expect(languagesFor(european, "ja").slice(0, 3)).toEqual(["English", "Spanish", "French"]);
  expect(languagesFor(world, "en").slice(0, 4)).toEqual([
    "English",
    "Chinese",
    "Hindi",
    "Afrikaans",
  ]);
});

test("finds languages even when the catalog and Intl.DisplayNames use different names", () => {
  const catalog = [
    "Bengali",
    "Chinese",
    "English",
    "Maori",
    "Norwegian",
    "Nynorsk",
    "Portuguese",
    "Tagalog",
  ];
  const first = (locale: string) => languagesFor(catalog, locale)[0];
  expect(["nb-NO", "nn", "fil", "mi", "bn", "zh-Hant-TW", "pt-BR"].map(first)).toEqual([
    "Norwegian",
    "Nynorsk",
    "Tagalog",
    "Maori",
    "Bengali",
    "Chinese",
    "Portuguese",
  ]);
});

test("lists languages when the browser reports an invalid language code", () => {
  for (const locale of ["C", "", "en_US"]) {
    expect(languagesFor(["Spanish", "English"], locale)).toEqual(["English", "Spanish"]);
  }
});

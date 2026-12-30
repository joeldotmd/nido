import type { SpeechModel } from "@nido/chats/contract";
import { accuracyOf, errorRateOf } from "@nido/chats/screens";
import { expect, test } from "vitest";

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

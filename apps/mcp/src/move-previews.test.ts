import { expect, test } from "bun:test";
import type { ContentTransferPlan } from "@nido/core";
import { createMovePreviews } from "./move-previews.js";

const HOUR = 60 * 60_000;
// The store reads only the ID.
const plan = (id: string) => ({ id }) as ContentTransferPlan;

test("keeps the 10 newest previews for 1h and never drops a running move", () => {
  let now = 0;
  const previews = createMovePreviews(() => now);
  const kept = () => Array.from({ length: 13 }, (_, index) => `${index}`).filter(previews.get);
  for (let index = 0; index < 11; index += 1) previews.add(plan(`${index}`));
  expect(kept()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);

  const run = { end: undefined, calledOff: false, hasStarted: async () => true };
  const wait = async () => ({ kind: "running" as const });
  previews.get("1")!.run = { ...run, wait };
  previews.add(plan("11"));
  expect(kept()).toEqual(["1", "3", "4", "5", "6", "7", "8", "9", "10", "11"]);

  now = HOUR - 1;
  previews.renew("3");
  now = HOUR;
  expect(kept()).toEqual(["1", "3"]);
});

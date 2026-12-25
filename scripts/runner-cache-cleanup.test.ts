import { expect, test } from "bun:test";
import { generations } from "./runner-cache-cleanup.js";

test("generations lists Bun cache generations oldest first, and nothing else", () => {
  expect(
    generations([
      "ms-playwright",
      "bun-1700000000200",
      "removing-bun-1",
      "bun",
      "bun-1700000000100",
      "bun-x",
    ]),
  ).toEqual([
    { name: "bun", createdAt: 0 },
    { name: "bun-1700000000100", createdAt: 1700000000100 },
    { name: "bun-1700000000200", createdAt: 1700000000200 },
  ]);
});

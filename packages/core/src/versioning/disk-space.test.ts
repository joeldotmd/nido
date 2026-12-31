import { expect, test } from "bun:test";
import { firstVersionRoom } from "./disk-space.js";

const MB = 1024 ** 2;
const GB = 1024 ** 3;

test.each<[string, number, number | null, "fits" | "ask" | "refuse"]>([
  ["exactly 1 GB", GB, 100 * GB, "fits"],
  ["over 1 GB", GB + 1, 100 * GB, "ask"],
  ["exactly 10% of the free space", 200 * MB, 2000 * MB, "fits"],
  ["over 10% of the free space", 200 * MB + 1, 2000 * MB, "ask"],
  ["all but 1 GB of the free space", 4 * GB, 5 * GB, "ask"],
  ["more than that", 4 * GB + 1, 5 * GB, "refuse"],
  ["a small Nest on a full disk", MB, 900 * MB, "refuse"],
  ["a small Nest and unknown free space", MB, null, "fits"],
  ["a large Nest and unknown free space", 2 * GB, null, "ask"],
])("a first version of %s", (_, estimatedBytes, freeBytes, answer) => {
  expect(firstVersionRoom(estimatedBytes, freeBytes)).toEqual({
    answer,
    estimatedBytes,
    freeBytes,
    neededBytes: estimatedBytes + GB,
  });
});

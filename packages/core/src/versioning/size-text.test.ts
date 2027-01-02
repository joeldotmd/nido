import { expect, test } from "bun:test";
import { sizeOfTotalText, sizeText } from "./size-text.js";

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

test("a size has at most one decimal, in the largest unit that fits", () => {
  expect(sizeText(1.44 * GB)).toBe("1.4 GB");
  expect(sizeText(5 * GB)).toBe("5 GB");
  expect(sizeText(1023.99 * MB)).toBe("1 GB");
  expect(sizeText(640 * KB)).toBe("640 KB");
  expect(sizeText(0)).toBe("0 KB");
  expect(sizeText(1, "up")).toBe("1 KB");
  expect(sizeText(1.4 * KB)).toBe("1 KB");
  expect(sizeText(2.01 * GB, "up")).toBe("2.1 GB");
});

test("progress uses the unit of the total and never passes it", () => {
  expect(sizeOfTotalText(0.55 * GB, 1.4 * GB)).toBe("0.5 of 1.4 GB");
  expect(sizeOfTotalText(3 * KB, 2 * MB)).toBe("0 of 2 MB");
  expect(sizeOfTotalText(1.44 * GB, 1.42 * GB)).toBe("1.4 of 1.4 GB");
});

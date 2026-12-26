import { describe, expect, test } from "bun:test";
import {
  duplicatePageIdText,
  identityChangedText,
  recordKindChangedText,
  severalRecordsText,
} from "./catalog-finding-text.js";

describe("catalog finding text", () => {
  test("says each problem in plain words, with its paths in backticks", () => {
    expect(severalRecordsText("notes.txt", ["ID1", "ID2"])).toBe(
      "Unable to tell which ID `notes.txt` has: the records ID1, ID2 all point to it.",
    );
    expect(recordKindChangedText("archive", "file", "container")).toBe(
      "Unable to use the ID record for `archive`: it was recorded as a file, but it's a folder now.",
    );
    expect(recordKindChangedText("notes", "file", "page")).toBe(
      "Unable to use the ID record for `notes`: it was recorded as a file, but it's a page now.",
    );
    expect(duplicatePageIdText(["a", "b"], "ID1")).toBe(
      "Unable to tell `a` and `b` apart: they have the same ID (ID1).",
    );
    expect(duplicatePageIdText(["a", "b", "c"], "ID1")).toBe(
      "Unable to tell `a`, `b`, and `c` apart: they have the same ID (ID1).",
    );
    expect(identityChangedText("plan.md", "ID1", "ID2")).toBe(
      "Unable to keep the ID of `plan.md`: it changed from ID1 to ID2.",
    );
  });
});

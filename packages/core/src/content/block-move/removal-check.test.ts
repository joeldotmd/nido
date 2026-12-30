import { expect, test } from "bun:test";
import { mdastParser } from "../markdown/mdast-parser.js";
import { readDocument } from "../page-edit/start-document.js";
import { removesOnly } from "./removal-check.js";

const removes = (before: string, key: string, after: string) => {
  const document = readDocument(before, mdastParser);
  const blocks = [document.byKey.get(key)!];
  return removesOnly(before, after, { document, blocks }, mdastParser);
};

test("allows lists to merge, empty quotes to disappear and items to be renumbered", () => {
  expect(removes("- a\n\nTwo\n\n- b\n", "b1", "- a\n- b\n")).toBe(true);
  expect(removes("> Two\n\nOne\n", "b0.0", "One\n")).toBe(true);
  expect(removes("9. a\n10. b\n    c\n", "b0.0", "9. b\n   c\n")).toBe(true);
});

test("rejects a removal if another block disappears or changes type", () => {
  const trip = "- Trip\n  1. Book\n  2. Pack\n";
  expect(removes(trip, "b0.0.0.0", "- Trip\n  2. Pack\n")).toBe(false);
  expect(removes(trip, "b0.0.0.0", "- Trip\n  1. Pack\n")).toBe(true);
  expect(removes("One\n\nTwo\n\nThree\n", "b1", "One\n")).toBe(false);
  expect(removes("x\n- a\n-\n", "b1.0", "x\n-\n")).toBe(false);
});

import { expect, test } from "bun:test";
import { lookupLine, parseLookup, type SavedVersion } from "./saved-version.js";

const file = { path: "a.md", what: "added" as const, object: "a".repeat(40), size: 3 };
const version: SavedVersion = {
  v: 1,
  id: "b".repeat(40),
  parents: [],
  time: "2026-11-10T09:00:00.000Z",
  name: "Saved changes",
  files: [file],
};

test("a line comes back as it was written", () => {
  expect(parseLookup(lookupLine(version))).toEqual([version]);
});

test.each<[string, object]>([
  ["an ID that isn't Git's", { id: "--help" }],
  ["a time in another form", { time: "yesterday" }],
  ["a parent that isn't an ID", { parents: [1] }],
  ["no files", { files: undefined }],
  ["a file without a path", { files: [{ ...file, path: "" }] }],
  ["an unknown kind of change", { files: [{ ...file, what: "gone" }] }],
  ["content that isn't an ID", { files: [{ ...file, object: "HEAD" }] }],
  ["a size below zero", { files: [{ ...file, size: -1 }] }],
])("a damaged line makes the file unusable: %s", (_, damage) => {
  expect(parseLookup(`${JSON.stringify({ ...version, ...damage })}\n`)).toBeNull();
});

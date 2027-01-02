import { afterAll, beforeAll, expect, test } from "bun:test";
import type { FoundVersion, LineChange, SavedFile, SavedVersion } from "@nido/core/versioning";
import { configureCliColor } from "../ui/style.js";
import {
  differenceLines,
  distinctIds,
  fileEntry,
  textLines,
  versionLines,
} from "./versions-view.js";

beforeAll(() => void configureCliColor("never"));
afterAll(() => void configureCliColor("never"));

const compared = (...lines: LineChange[]) =>
  differenceLines({ before: "a.md", after: "a.md", comparison: { kind: "text", lines } });
const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => `${from + at}\n`).join("");

test("shows three unchanged lines around each change", () => {
  expect(
    compared(
      { text: numbered(1, 9), change: "same" },
      { text: "old\n", change: "removed" },
      { text: "new\n", change: "added" },
      { text: numbered(11, 17), change: "same" },
      { text: "more\n", change: "added" },
      { text: numbered(18, 40), change: "same" },
    ),
  ).toEqual([
    "a.md",
    "  … 6 unchanged lines",
    ...["  7", "  8", "  9", "- old", "+ new"],
    // One line isn't worth hiding.
    ...["  11", "  12", "  13", "  14", "  15", "  16", "  17", "+ more", "  18", "  19", "  20"],
    "  … 20 unchanged lines",
  ]);
});

test("explains changes that would look the same", () => {
  const end = compared({ text: "a", change: "removed" }, { text: "a\n", change: "added" });
  expect(end).toEqual(["a.md", "- a", "  (No line break at the end)", "+ a"]);
  expect(compared({ text: "a\r\n", change: "removed" }, { text: "a\n", change: "added" })).toEqual([
    "a.md",
    "Only the line endings are different.",
  ]);
  const comparison = { kind: "sizes", before: 5_000_000, after: 5_000_001 } as const;
  expect(differenceLines({ before: "a", after: "a", comparison })).toEqual([
    "a",
    "Changed: 5,000,000 bytes → 5,000,001 bytes",
  ]);
});

test("a file can't send commands to the terminal, and color only adds to the signs", () => {
  const lines: LineChange[] = [
    { text: "\u001b[2Jold\tone\n", change: "removed" },
    { text: "new\n", change: "added" },
  ];
  expect(textLines("\u001b[2Jold\tone\r\ntwo\n")).toEqual([" [2Jold\tone", "two"]);
  const plain = compared(...lines);
  expect(plain).toEqual(["a.md", "-  [2Jold\tone", "+ new"]);
  configureCliColor("always");
  const colored = compared(...lines);
  configureCliColor("never");
  expect(colored[1]).toBe(`\u001b[31m${plain[1]}\u001b[39m`);
  expect(colored[2]).toBe(`\u001b[32m${plain[2]}\u001b[39m`);
});

test("names can't send commands to the terminal either", () => {
  const bad = "\u001b[2J";
  const file: SavedFile = {
    path: `${bad}b`,
    from: `a/${bad}a`,
    object: "",
    size: 0,
    what: "changed",
  };
  const version: SavedVersion = {
    ...{ v: 1, id: "a1b2c3d4", parents: [], time: "2026-11-10T09:00:00.000Z", files: [file] },
    ...{ name: bad, note: bad, deviceName: bad, client: bad },
  };
  const found: FoundVersion = { version, history: "main" };
  const comparison = { kind: "same" } as const;
  const lines = [
    ...fileEntry({ ...found, file, hasNewContent: true }).lines,
    ...versionLines(found),
    ...differenceLines({ before: `${bad}a`, after: file.path, comparison }),
    ...differenceLines({ before: null, after: file.path, comparison }),
  ];
  expect(lines.join("\n").match(/\[2J/g)?.length).toBeGreaterThan(10);
  expect(lines.join("\n")).not.toContain("\u001b");
});

test("IDs that begin alike get longer until they differ", () => {
  expect(distinctIds(["a1b2c3d4e5f6", "a1b2ffffffff"])).toEqual(["a1b2c3d4", "a1b2ffff"]);
  expect(distinctIds(["a1b2c3d4e5f6", "a1b2c3d4e7f6"])).toEqual(["a1b2c3d4e5", "a1b2c3d4e7"]);
});

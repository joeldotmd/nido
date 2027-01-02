import { describe, expect, test } from "bun:test";
import { createId } from "../../utils/id.js";
import { changedFiles, type FileChange, type FileSide } from "./changed-files.js";

const [ONE, TWO] = [createId(), createId()];
const NOTHING = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";

const side = (path: string, content: string, id?: string): FileSide => {
  const object = content === "" ? NOTHING : content.repeat(40).slice(0, 40);
  const file: FileSide = { path, object, size: content.length, link: false };
  if (id !== undefined) file.id = id;
  return file;
};
const change = (before: FileSide | null, after: FileSide | null): FileChange => ({
  before,
  after,
  isMove: before !== null && after !== null && before.path !== after.path,
});

/** Each file as `<what> <path>`, with where it came from. */
const told = (...changes: FileChange[]) =>
  changedFiles(changes).map(
    ({ what, path, from, guessed }) =>
      `${what} ${path}${from === undefined ? "" : ` ${guessed ? "maybe " : ""}from ${from}`}`,
  );

describe("a moved file is certain", () => {
  test("by its ID, whatever Git took it for", () => {
    expect(
      told(
        change(side("a.md", "a", ONE), side("b.md", "b", TWO)),
        change(null, side("c.md", "c", ONE)),
      ),
    ).toEqual(["added b.md", "changed c.md from a.md"]);
  });

  test("by its ID, when two files change places or another takes the old one", () => {
    expect(
      told(
        change(side("a.md", "a", ONE), side("a.md", "b", TWO)),
        change(side("b.md", "b", TWO), side("b.md", "a", ONE)),
      ),
    ).toEqual(["changed a.md from b.md", "changed b.md from a.md"]);
    expect(
      told(
        change(side("a.md", "a", ONE), side("a.md", "b", TWO)),
        change(null, side("b.md", "a", ONE)),
      ),
    ).toEqual(["added a.md", "changed b.md from a.md"]);
  });

  test("by exactly equal content, also when only capitals or accents differ", () => {
    expect(told(change(side("a.txt", "a"), side("A.txt", "a")))).toEqual([
      "changed A.txt from a.txt",
    ]);
    expect(told(change(side("\u00e9.txt", "a"), side("e\u0301.txt", "a")))).toEqual([
      "changed e\u0301.txt from \u00e9.txt",
    ]);
  });
});

describe("a moved file is a guess", () => {
  test("when its content changed too", () => {
    expect(told(change(side("a.txt", "a"), side("b.txt", "b")))).toEqual([
      "changed b.txt maybe from a.txt",
    ]);
  });

  test("when it's empty, or another file has the same content", () => {
    expect(told(change(side("a.txt", ""), side("b.txt", "")))).toEqual([
      "changed b.txt maybe from a.txt",
    ]);
    expect(
      told(change(side("a.txt", "a"), side("b.txt", "a")), change(side("c.txt", "a"), null)),
    ).toEqual(["changed b.txt maybe from a.txt", "deleted c.txt"]);
  });
});

test("files with different IDs are never one, even with equal content", () => {
  expect(told(change(side("a.md", "a", ONE), side("b.md", "a", TWO)))).toEqual([
    "deleted a.md",
    "added b.md",
  ]);
});

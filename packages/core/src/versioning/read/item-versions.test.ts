import { describe, expect, test } from "bun:test";
import { findItemVersions, type ItemQuery } from "./item-versions.js";
import { TestNest } from "./test-nest.js";

function fileHistory(nest: TestNest, query: ItemQuery) {
  const found = findItemVersions(nest.versions, query);
  if (found?.kind !== "file") throw new Error(`Not a file: ${found?.kind}`);
  return found;
}

/** Each version as `<minute> <what> <path>`, with `=` when only the place changed. */
const told = (nest: TestNest, query: ItemQuery) =>
  fileHistory(nest, query).versions.map(({ version, history, file, hasNewContent }) => {
    const from = file.from === undefined ? "" : ` ${file.guessed ? "maybe " : ""}from ${file.from}`;
    const isMoveOnly = !hasNewContent && file.what !== "deleted";
    const mark = `${isMoveOnly ? " =" : ""}${history === "main" ? "" : " (private)"}`;
    return `${Number(version.time.slice(14, 16))} ${file.what} ${file.path}${from}${mark}`;
  });

const folderTold = (nest: TestNest, query: ItemQuery) => {
  const found = findItemVersions(nest.versions, query);
  if (found?.kind !== "folder") throw new Error(`Not a folder: ${found?.kind}`);
  return found.versions.map(
    ({ version, path, files, from, guessed }) =>
      `${Number(version.time.slice(14, 16))} ${path}: ${files.map(({ file }) => file.path).join(", ")}` +
      (from === undefined ? "" : ` ${guessed ? "maybe " : ""}from ${from}`),
  );
};

describe("a file with an ID", () => {
  const nest = new TestNest()
    .save({ "Plan.md": "one #A", "b.txt": "b" })
    .save({ "Plan.md": "two #A", "b.txt": "b" })
    .save({ "Work/Plan.md": "two #A", "b.txt": "b" })
    .save({ "Work/Plan.md": "two #A", "b.txt": "changed" })
    .save({ "Work/Old plan.md": "something else #A", "b.txt": "changed" });
  const all = [
    "5 changed Work/Old plan.md from Work/Plan.md",
    "3 changed Work/Plan.md from Plan.md =",
    "2 changed Plan.md",
    "1 added Plan.md",
  ];

  test("is found by its ID, its path now, and every path it had", () => {
    expect(told(nest, { id: "A" })).toEqual(all);
    for (const path of ["Work/Old plan.md", "Work/Plan.md", "Plan.md"]) {
      expect(told(nest, { path })).toEqual(all);
      expect(told(nest, { path, id: "A" })).toEqual(all);
    }
    expect(findItemVersions(nest.versions, { path: "Never.md" })).toBeNull();
    expect(findItemVersions(nest.versions, { id: "Z" })).toBeNull();
  });

  test("is found by its path when no version knows the ID yet", () => {
    expect(told(nest, { path: "b.txt", id: "new" })).toEqual(["4 changed b.txt", "1 added b.txt"]);
  });

  test("goes on after it was deleted and came back somewhere else", () => {
    const back = new TestNest()
      .save({ "a.md": "one #A", "b.txt": "b" })
      .save({ "b.txt": "b" })
      .save({ "c.md": "one #A", "b.txt": "b" });
    const versions = ["3 added c.md =", "2 deleted a.md", "1 added a.md"];
    expect(told(back, { path: "c.md" })).toEqual(versions);
    expect(told(back, { id: "A" })).toEqual(versions);
  });

  test("had none at first", () => {
    const later = new TestNest()
      .save({ "Draft.md": "one" })
      .save({ "Plan.md": "one" })
      .save({ "Plan.md": "two #A" })
      .save({ "Work/Plan.md": "three #A" });
    expect(told(later, { id: "A" })).toEqual([
      "4 changed Work/Plan.md from Plan.md",
      "3 changed Plan.md",
      "2 changed Plan.md from Draft.md =",
      "1 added Draft.md",
    ]);
  });
});

describe("a file without an ID", () => {
  test("is followed through certain and probable moves", () => {
    const nest = new TestNest()
      .save({ "a.txt": "one" })
      .save({ "b.txt": "one" })
      .save({ "c.txt": "one and more" }, { guess: { "c.txt": "b.txt" } });
    for (const path of ["a.txt", "b.txt", "c.txt"]) {
      expect(told(nest, { path })).toEqual([
        "3 changed c.txt maybe from b.txt",
        "2 changed b.txt from a.txt =",
        "1 added a.txt",
      ]);
    }
  });

  test("keeps its history when only capitals or accents change", () => {
    const names = [
      ["plan.txt", "Plan.txt"],
      ["caf\u00e9.txt", "cafe\u0301.txt"],
    ] as const;
    for (const [before, after] of names) {
      const nest = new TestNest().save({ [before]: "one" }).save({ [after]: "one" });
      const versions = [`2 changed ${after} from ${before} =`, `1 added ${before}`];
      expect(told(nest, { path: after })).toEqual(versions);
      expect(told(nest, { path: before })).toEqual(versions);
    }
  });
});

describe("two items at one path", () => {
  test("a new file isn't the one that was deleted there, which is offered", () => {
    const nest = new TestNest()
      .save({ "a.txt": "old", b: "b" })
      .save({ b: "b" })
      .save({ "a.txt": "new", b: "b" });
    expect(told(nest, { path: "a.txt" })).toEqual(["3 added a.txt"]);
    const { earlier } = fileHistory(nest, { path: "a.txt" });
    expect(earlier).toEqual({ path: "a.txt", history: "main", deletedIn: nest.id(2) });
    expect(told(nest, { path: "a.txt", deletedIn: nest.id(2) })).toEqual([
      "2 deleted a.txt",
      "1 added a.txt",
    ]);
    expect(findItemVersions(nest.versions, { path: "b", deletedIn: nest.id(2) })).toBeNull();
  });

  test("replaced within one save, or by a file that moved there", () => {
    const replaced = new TestNest().save({ "a.md": "one #A" }).save({ "a.md": "two #B" });
    expect(told(replaced, { path: "a.md" })).toEqual(["2 added a.md"]);
    expect(fileHistory(replaced, { path: "a.md" }).earlier?.deletedIn).toBe(replaced.id(2));
    expect(told(replaced, { id: "A" })).toEqual(["2 deleted a.md", "1 added a.md"]);

    const swapped = new TestNest()
      .save({ "a.md": "one #A", "b.md": "two #B" })
      .save({ "a.md": "two #B", "b.md": "one #A" });
    expect(told(swapped, { path: "a.md" })).toEqual(["2 changed a.md from b.md =", "1 added b.md"]);
    expect(told(swapped, { id: "A" })).toEqual(["2 changed b.md from a.md =", "1 added a.md"]);
  });

  test("a new file at a path that another item moved away from", () => {
    const nest = new TestNest()
      .save({ "a.md": "one #A" })
      .save({ "b.md": "one #A" })
      .save({ "a.md": "new", "b.md": "one #A" });
    expect(told(nest, { path: "a.md" })).toEqual(["3 added a.md"]);
    expect(fileHistory(nest, { path: "a.md" }).earlier).toBeNull();
  });
});

describe("two files with the same ID", () => {
  const start = () => new TestNest().save({ "a.md": "one #A" });
  const copied = () => start().save({ "a.md": "one #A", "copy.md": "two #A" });

  test("each is followed by its path, with a warning", () => {
    const nest = copied().save({ "a.md": "three #A", "copy.md": "two #A" });
    expect(told(nest, { path: "a.md", id: "A" })).toEqual(["3 changed a.md", "1 added a.md"]);
    expect(told(nest, { path: "copy.md", id: "A" })).toEqual(["2 added copy.md"]);
    for (const path of ["a.md", "copy.md"]) {
      expect(fileHistory(nest, { path }).hasDuplicateId).toBe(true);
    }
    expect(fileHistory(start(), { path: "a.md" }).hasDuplicateId).toBe(false);
  });

  test("a copy goes on for the original that was deleted later", () => {
    const nest = copied().save({ "copy.md": "two #A" });
    expect(told(nest, { id: "A" })).toEqual(["2 added copy.md", "1 added a.md"]);
  });
});

describe("a file in both histories", () => {
  test("stays the same when its folder becomes private, also when the main version is late", () => {
    const before = { "Journal/day.txt": "one", b: "b" };
    const after = { "Journal/day.txt": "two", b: "b" };
    const isPrivate = { privateFolder: "Journal" };
    const versions = ["2 changed Journal/day.txt (private)", "1 added Journal/day.txt"];
    const nest = new TestNest().save(before).save(after, isPrivate);
    expect(told(nest, { path: "Journal/day.txt" })).toEqual(versions);
    const late = new TestNest().save(before).save(after, { ...isPrivate, only: "device-only" });
    expect(told(late, { path: "Journal/day.txt" })).toEqual(versions);
    late.save(after, isPrivate);
    expect(told(late, { path: "Journal/day.txt" })).toEqual(versions);
    expect(folderTold(late, { path: "Journal" })).toEqual([
      "2 Journal: Journal/day.txt",
      "1 Journal: Journal/day.txt",
    ]);
  });

  test("keeps its history when it moves to a private folder and back", () => {
    const nest = new TestNest()
      .save({ "a.txt": "one", "b.txt": "b" })
      .save({ "Private/a.txt": "one", "b.txt": "b" })
      .save({ "Private/a.txt": "two", "b.txt": "b" })
      .save({ "a.txt": "two", "b.txt": "b" });
    for (const path of ["a.txt", "Private/a.txt"]) {
      expect(told(nest, { path })).toEqual([
        "4 changed a.txt from Private/a.txt =",
        "3 changed Private/a.txt (private)",
        "2 changed Private/a.txt from a.txt = (private)",
        "1 added a.txt",
      ]);
    }
  });

  test("moves with new content only by its ID, not by a guess", () => {
    const nest = new TestNest()
      .save({ "a.txt": "one", "b.md": "one #B", c: "c" })
      .save({ "Private/a.txt": "two", "Private/b.md": "three #B", c: "c" });
    expect(told(nest, { path: "Private/a.txt" })).toEqual(["2 added Private/a.txt (private)"]);
    expect(told(nest, { path: "a.txt" })).toEqual(["2 deleted a.txt", "1 added a.txt"]);
    expect(told(nest, { id: "B" })).toEqual([
      "2 changed Private/b.md from b.md (private)",
      "1 added b.md",
    ]);
  });

  test("isn't taken for another file with the same content", () => {
    const nest = new TestNest()
      .save({ "a.txt": "same", "b.txt": "same", "empty.txt": "", c: "c" })
      .save({ "Private/a.txt": "same", "Private/empty.txt": "", c: "c" });
    expect(told(nest, { path: "Private/a.txt" })).toEqual(["2 added Private/a.txt (private)"]);
    expect(told(nest, { path: "Private/empty.txt" })).toHaveLength(1);
  });
});

test("a file that a rule left out for a while is still the same", () => {
  const nest = new TestNest()
    .save({ "a.log": "one", b: "b" })
    .save({ b: "b" }, { left: { "a.log": "excluded-pattern" } })
    .save({ "a.log": "two", b: "b" });
  expect(told(nest, { path: "a.log" })).toEqual([
    "3 added a.log",
    "2 deleted a.log",
    "1 added a.log",
  ]);
});

test("goes on into an older history that was joined, also when both overlap in time", () => {
  const older = new TestNest("older")
    .save({ "Draft.md": "zero #A", "note.txt": "n", "gone.txt": "x" })
    .save({ "Plan.md": "one #A", "note.txt": "n", "gone.txt": "x" })
    .save({ "Plan.md": "two #A", "note.txt": "n" })
    .save({ "Plan.md": "three #A", "note.txt": "n" });
  const nest = new TestNest("nido", 8)
    .save({ "Work/Plan.md": "three #A", "note.txt": "n" })
    .join(older)
    .save({ "Work/Plan.md": "four #A", "note.txt": "n" });
  const paths = fileHistory(nest, { id: "A" }).versions.map(({ file }) => file.path);
  expect(paths.sort()).toEqual([
    "Draft.md",
    "Plan.md",
    "Plan.md",
    "Plan.md",
    "Work/Plan.md",
    "Work/Plan.md",
  ]);
  expect(fileHistory(nest, { id: "A" }).hasDuplicateId).toBe(false);
  expect(fileHistory(nest, { path: "note.txt" }).versions).toHaveLength(2);
  expect(told(nest, { path: "gone.txt" })).toEqual(["3 deleted gone.txt", "1 added gone.txt"]);
});

describe("a folder", () => {
  test("has every version that changed something inside, and is followed when all of it moves", () => {
    const nest = new TestNest()
      .save({ "Trips/a.txt": "a", "Trips/b/c.txt": "c", "Trips 2.txt": "t" })
      .save({ "Trips/a.txt": "a2", "Trips/b/c.txt": "c", "Trips 2.txt": "t" })
      .save({ "Trips/a.txt": "a2", "Trips/b/c.txt": "c", "Trips 2.txt": "t2" })
      .save({ "Old/Trips/a.txt": "a2", "Old/Trips/b/c.txt": "c", "Trips 2.txt": "t2" });
    const all = [
      "4 Old/Trips: Old/Trips/a.txt, Old/Trips/b/c.txt from Trips",
      "2 Trips: Trips/a.txt",
      "1 Trips: Trips/a.txt, Trips/b/c.txt",
    ];
    expect(folderTold(nest, { path: "Old/Trips" })).toEqual(all);
    expect(folderTold(nest, { path: "Trips" })).toEqual(
      all.map((one) => one.replace(/^4.*$/, "4 Trips: Old/Trips/a.txt, Old/Trips/b/c.txt")),
    );
  });

  test("only gave or took some files", () => {
    const gave = new TestNest()
      .save({ "A/one.txt": "1", "A/two.txt": "2" })
      .save({ "B/one.txt": "1", "A/two.txt": "2" });
    expect(folderTold(gave, { path: "B" })).toEqual(["2 B: B/one.txt"]);
    const took = new TestNest()
      .save({ "A/one.txt": "1", "B/two.txt": "2" })
      .save({ "B/one.txt": "1", "B/two.txt": "2" });
    expect(folderTold(took, { path: "B" })).toEqual(["2 B: B/one.txt", "1 B: B/two.txt"]);
  });

  test("moved with its ID record, or only probably", () => {
    const byRecord = new TestNest()
      .save({ "A/one.txt": "1", "A/two.txt": "2" }, { records: { F: { path: "A" } } })
      .save({ "B/one.txt": "1 new", "B/two.txt": "2 new" }, { records: { F: { path: "B" } } });
    const all = ["2 B: B/one.txt, B/two.txt from A", "1 A: A/one.txt, A/two.txt"];
    expect(
      folderTold(byRecord, { path: "B" }).map((one) =>
        one.replace("A/one.txt, A/two.txt, B/", "B/"),
      ),
    ).toEqual(all);
    expect(folderTold(byRecord, { id: "F" })).toEqual(folderTold(byRecord, { path: "B" }));
    expect(folderTold(byRecord, { path: "A" })).toEqual(folderTold(byRecord, { path: "B" }));

    const guessed = new TestNest()
      .save({ "A/one.txt": "1" })
      .save({ "B/one.txt": "1 new" }, { guess: { "B/one.txt": "A/one.txt" } });
    expect(folderTold(guessed, { path: "B" })).toEqual([
      "2 B: B/one.txt maybe from A",
      "1 A: A/one.txt",
    ]);
  });

  test("moved into a private folder", () => {
    const nest = new TestNest()
      .save({ "A/one.txt": "1", "A/two.txt": "2", c: "c" })
      .save({ "Private/A/one.txt": "1", "Private/A/two.txt": "2", c: "c" });
    expect(folderTold(nest, { path: "Private/A" })).toEqual([
      "2 Private/A: Private/A/one.txt, Private/A/two.txt from A",
      "1 A: A/one.txt, A/two.txt",
    ]);
  });

  test("took the path of a deleted file, and the other way round", () => {
    const nest = new TestNest()
      .save({ notes: "file", b: "b" })
      .save({ b: "b" })
      .save({ "notes/a.txt": "a", b: "b" });
    expect(folderTold(nest, { path: "notes" })).toEqual(["3 notes: notes/a.txt"]);
    nest.save({ b: "b" }).save({ notes: "file again", b: "b" });
    expect(told(nest, { path: "notes" })).toEqual(["5 added notes"]);
  });
});

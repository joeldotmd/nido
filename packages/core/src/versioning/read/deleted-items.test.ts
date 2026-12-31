import { expect, test } from "bun:test";
import { listDeletedItems } from "./deleted-items.js";
import { objectOf, TestNest } from "./test-nest.js";

const paths = (nest: TestNest) => listDeletedItems(nest.versions).map(({ path }) => path);

test("lists what was deleted, the last one first, with the last version that had it", () => {
  const nest = new TestNest()
    .save({ "a.txt": "one", "b.md": "b #B", c: "c" })
    .save({ "a.txt": "two", "b.md": "b #B", c: "c" })
    .save({ "b.md": "b #B", c: "c" })
    .save({ c: "c" });
  expect(listDeletedItems(nest.versions)).toMatchObject([
    { path: "b.md", id: "B", deletedIn: nest.id(4), lastVersion: nest.id(3) },
    {
      path: "a.txt",
      history: "main",
      deletedIn: nest.id(3),
      lastVersion: nest.id(2),
      time: "2026-11-10T09:03:00.000Z",
      file: { object: objectOf("two") },
    },
  ]);
});

test("leaves out what came back, moved, or was left out by a rule", () => {
  const nest = new TestNest()
    .save({
      back: "1",
      "id.md": "2 #A",
      moved: "3",
      ruled: "4",
      "copy.md": "5 #C",
      private: "6",
      d: "d",
    })
    .save(
      { now: "3", "copy.md": "5 #C", "copy 2.md": "5b #C", "Private/x": "6", d: "d" },
      { left: { ruled: "excluded-pattern" } },
    )
    .save({
      now: "3",
      back: "new",
      "Work/id.md": "2 #A",
      "copy 2.md": "5b #C",
      "Private/x": "6",
      d: "d",
    });
  expect(paths(nest)).toEqual([]);
  nest.save({ now: "3", back: "new", d: "d" });
  expect(paths(nest).sort()).toEqual(["Private/x", "Work/id.md", "copy 2.md"]);
  expect(listDeletedItems(nest.versions).find(({ path }) => path === "Private/x")).toMatchObject({
    history: "device-only",
    lastVersion: nest.id(2, "device-only"),
  });
});

test("says where a file probably moved", () => {
  const nest = new TestNest()
    .save({ "a.txt": "one" })
    .save({ "b.txt": "one or two" }, { guess: { "b.txt": "a.txt" } });
  expect(listDeletedItems(nest.versions)).toMatchObject([
    { path: "a.txt", probablyMovedTo: "b.txt", file: { object: objectOf("one") } },
  ]);
});

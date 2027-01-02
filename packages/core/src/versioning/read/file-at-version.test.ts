import { expect, test } from "bun:test";
import type { HistoryKind } from "../save-rules.js";
import { findFileAt, newestPath } from "./file-at-version.js";
import { findVersions } from "./saved-content.js";
import { TestNest } from "./test-nest.js";

/** What a path means in the version of a save. */
function at(nest: TestNest, save: number, path: string, history: HistoryKind = "main") {
  const [found] = findVersions(nest.versions, nest.id(save, history));
  if (!found) throw new Error(`Save ${save} has no version`);
  const lookup = findFileAt(nest.versions, found, path);
  if (lookup.kind !== "file") return lookup;
  return `${lookup.history} ${lookup.file.path}`;
}

test("the file at the path comes first, then the item that has the path now", () => {
  const nest = new TestNest()
    .save({ "a.md": "one #A", "b.txt": "b" })
    .save({ "Work/a.md": "one #A", "b.txt": "b" })
    .save({ "Work/a.md": "two #A", "b.txt": "b", "a.md": "new #B" });
  expect(at(nest, 1, "Work/a.md")).toBe("main a.md");
  expect(at(nest, 2, "a.md")).toEqual({ kind: "none", lastVersion: null });
  expect(at(nest, 3, "a.md")).toBe("main a.md");
  expect(at(nest, 3, "b.txt")).toBe("main b.txt");
  expect(at(nest, 1, "never.md")).toEqual({ kind: "none", lastVersion: null });
});

test("a deleted item names the last version that has it", () => {
  const nest = new TestNest()
    .save({ "a.txt": "one", "b.txt": "b" })
    .save({ "a.txt": "two", "b.txt": "b" })
    .save({ "b.txt": "b" })
    .save({ "b.txt": "c" });
  expect(at(nest, 2, "a.txt")).toBe("main a.txt");
  for (const save of [3, 4]) {
    expect(at(nest, save, "a.txt")).toEqual({ kind: "none", lastVersion: nest.id(2) });
  }
  expect(newestPath(nest.versions, "a.txt")).toBeNull();
});

test("a page is found by its folder, also after the folder moved", () => {
  const nest = new TestNest()
    .save({ "trip/page.md": "one #A", "trip/map.png": "map", "photos/a.png": "a" })
    .save({ "plans/trip/page.md": "one #A", "plans/trip/map.png": "map", "photos/a.png": "a" });
  expect(at(nest, 1, "trip")).toBe("main trip/page.md");
  expect(at(nest, 1, "plans/trip")).toBe("main trip/page.md");
  expect(newestPath(nest.versions, "trip/page.md", "A")).toBe("plans/trip/page.md");
  expect(newestPath(nest.versions, "trip")).toBe("plans/trip/page.md");
  expect(at(nest, 2, "photos")).toEqual({ kind: "folder" });
  // The second version moved everything out of it.
  expect(at(nest, 2, "trip")).toBe("main plans/trip/page.md");
});

test("a file that was device-only then comes from that history", () => {
  const nest = new TestNest()
    .save({ "Private/a.md": "one #A", "b.txt": "b" })
    .save({ "a.md": "one #A", "b.txt": "c" });
  expect(at(nest, 1, "a.md")).toBe("device-only Private/a.md");
  expect(at(nest, 1, "Private/a.md", "device-only")).toBe("device-only Private/a.md");
});

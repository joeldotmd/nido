import { describe, expect, test } from "bun:test";
import type { ItemSummary, SortOrder } from "./content-contract.js";
import { DEFAULT_SORT_ORDER, sortItems } from "./item-sort.js";

type Item = Pick<
  ItemSummary,
  "kind" | "name" | "modifiedAt" | "createdAt" | "size" | "pageRepresentation"
>;

function file(name: string, details: Partial<Item> = {}): Item {
  return {
    kind: "file",
    name,
    modifiedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    size: 1,
    ...details,
  };
}

const folder = (name: string): Item => ({ ...file(name), kind: "container", size: null });
const pageFolder = (name: string): Item => ({
  ...folder(name),
  kind: "page",
  pageRepresentation: "page-container",
});
const markdown = (name: string): Item => ({
  ...file(name),
  kind: "page",
  pageRepresentation: "standalone-markdown",
});

const names = (items: Item[], order: Partial<SortOrder>) =>
  sortItems(items, { ...DEFAULT_SORT_ORDER, ...order }).map((item) => item.name);

describe("sorting items", () => {
  test("sorts names naturally, folders and Page folders first by default", () => {
    const items = [file("file10"), file("File2"), folder("b"), pageFolder("a"), file("file2")];
    expect(names(items, {})).toEqual(["a", "b", "File2", "file2", "file10"]);
  });

  test("puts files first or mixes them with folders", () => {
    const items = [folder("b"), file("a"), file("c")];
    expect(names(items, { folders: "last" })).toEqual(["a", "c", "b"]);
    expect(names(items, { folders: "mixed" })).toEqual(["a", "b", "c"]);
  });

  test("reverses only the chosen key, keeping the folders grouping", () => {
    const items = [folder("x"), folder("y"), file("a"), file("b")];
    expect(names(items, { direction: "descending" })).toEqual(["y", "x", "b", "a"]);
  });

  test("sorts by modified time, then by name", () => {
    const items = [
      file("late", { modifiedAt: "2026-03-01T00:00:00.000Z" }),
      file("early-b", { modifiedAt: "2026-01-01T00:00:00.000Z" }),
      file("early-a", { modifiedAt: "2026-01-01T00:00:00.000Z" }),
    ];
    expect(names(items, { by: "modified" })).toEqual(["early-a", "early-b", "late"]);
    expect(names(items, { by: "modified", direction: "descending" })).toEqual([
      "late",
      "early-a",
      "early-b",
    ]);
  });

  test("puts items without a birthtime last in both directions", () => {
    const items = [
      file("none", { createdAt: null }),
      file("new", { createdAt: "2026-02-01T00:00:00.000Z" }),
      file("old", { createdAt: "2025-01-01T00:00:00.000Z" }),
    ];
    expect(names(items, { by: "created" })).toEqual(["old", "new", "none"]);
    expect(names(items, { by: "created", direction: "descending" })).toEqual([
      "new",
      "old",
      "none",
    ]);
  });

  test("sorts by size, with folders together by name", () => {
    const items = [
      file("big", { size: 900 }),
      folder("b"),
      file("small", { size: 3 }),
      folder("a"),
    ];
    expect(names(items, { by: "size", folders: "mixed" })).toEqual(["small", "big", "a", "b"]);
    expect(names(items, { by: "size", direction: "descending" })).toEqual([
      "a",
      "b",
      "big",
      "small",
    ]);
  });

  test("sorts by kind: Pages, folders, then files by extension", () => {
    const items = [
      file("b.txt"),
      folder("folder"),
      file("a.png"),
      markdown("note.md"),
      pageFolder("page"),
      file("c.png"),
    ];
    expect(names(items, { by: "kind", folders: "mixed" })).toEqual([
      "note.md",
      "page",
      "folder",
      "a.png",
      "c.png",
      "b.txt",
    ]);
  });

  test("returns a sorted copy", () => {
    const items = [file("b"), file("a")];
    sortItems(items, DEFAULT_SORT_ORDER);
    expect(items.map((item) => item.name)).toEqual(["b", "a"]);
  });
});

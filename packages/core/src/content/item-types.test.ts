import { describe, expect, test } from "bun:test";
import { itemTypeNamed, matchesItemTypes, type ItemType, type TypedItem } from "./item-types.js";

const folder: TypedItem = { kind: "container", role: null };
const pageFolder: TypedItem = { kind: "page", pageRepresentation: "page-container", role: null };
const project: TypedItem = { kind: "page", pageRepresentation: "page-container", role: "project" };
const markdown: TypedItem = {
  kind: "page",
  pageRepresentation: "standalone-markdown",
  role: null,
};
const file: TypedItem = { kind: "file", role: null };
const reference: TypedItem = { kind: "reference", role: null };
const brokenReference: TypedItem = { kind: "invalid-reference", role: null };
const symlink: TypedItem = { kind: "symlink", role: null };

const items = { folder, pageFolder, project, markdown, file, reference, brokenReference, symlink };

const matching = (types: ItemType[]) =>
  Object.entries(items)
    .filter(([, item]) => matchesItemTypes(item, types))
    .map(([name]) => name);

describe("item types", () => {
  test("names each type, with directory for a folder", () => {
    expect(itemTypeNamed("page")).toBe("page");
    expect(itemTypeNamed("directory")).toBe("folder");
    expect(itemTypeNamed("Page")).toBeUndefined();
    expect(itemTypeNamed("container")).toBeUndefined();
  });

  test("matches each type", () => {
    expect(matching(["page"])).toEqual(["pageFolder", "project", "markdown"]);
    expect(matching(["project"])).toEqual(["project"]);
    expect(matching(["folder"])).toEqual(["folder"]);
    expect(matching(["file"])).toEqual(["file"]);
    expect(matching(["markdown"])).toEqual(["markdown"]);
    expect(matching(["reference"])).toEqual(["reference", "brokenReference"]);
  });

  test("matches any of several types, and everything when none are asked for", () => {
    expect(matching(["folder", "file"])).toEqual(["folder", "file"]);
    expect(matching([])).toEqual(Object.keys(items));
  });
});

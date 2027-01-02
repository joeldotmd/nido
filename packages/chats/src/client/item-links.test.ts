import { describe, expect, test } from "bun:test";
import { isPathLink, linkedItem, type LinkPlaces } from "./item-links";

const places: LinkPlaces = {
  folder: "~/nido/nests/personal/projects/site",
  nestFolders: ["/home/demo/nido/nests/personal", "~/nido/nests/personal"],
  complete: true,
};
const item = (path: string, hash = "") => ({ kind: "item" as const, path, hash });
const outside = { kind: "outside" as const };

describe("isPathLink", () => {
  test.each([
    "notes.md",
    "./notes.md",
    "../notes.md",
    "/projects/a.md",
    "~/nido/a.md",
    "src/file.ts:12",
    "file.ts:12",
    "file.ts:12:3",
    "file.ts:12#part",
    "C:\\Nest\\a.md",
    "C:/Nest/a.md",
  ])("takes %s", (href) => expect(isPathLink(href)).toBe(true));

  test.each([
    "",
    "#heading",
    "?q=1",
    "https://example.com/a.md",
    "//example.com/a.md",
    "mailto:a@example.com",
    "javascript:alert(1)",
    "JavaScript:12",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,hi",
    "vbscript:x",
    "file:///etc/passwd",
    "streamdown:incomplete-link",
    "/n/Personal-abc123/page/Notes-def456",
  ])("leaves %s alone", (href) => expect(isPathLink(href)).toBe(false));
});

describe("linkedItem", () => {
  test.each([
    ["notes.md", item("projects/site/notes.md")],
    ["./notes.md", item("projects/site/notes.md")],
    ["../other/notes.md", item("projects/other/notes.md")],
    ["../../", item(".")],
    ["docs/", item("projects/site/docs")],
    ["/projects/a.md", item("projects/a.md")],
    ["/home/demo/nido/nests/personal/a.md", item("a.md")],
    ["/home/demo/nido/nests/personal", item(".")],
    ["~/nido/nests/personal/a.md", item("a.md")],
    ["My%20notes.md", item("projects/site/My notes.md")],
    ["My notes.md", item("projects/site/My notes.md")],
    ["%D9%85.md", item("projects/site/م.md")],
    ["100%.md", item("projects/site/100%.md")],
    ["a%23b.md", item("projects/site/a#b.md")],
    ["notes.md#next-steps", item("projects/site/notes.md", "next-steps")],
    ["notes.md#%D9%85", item("projects/site/notes.md", "م")],
    ["file.ts:12", item("projects/site/file.ts", "L12")],
    ["src/file.ts:12:3", item("projects/site/src/file.ts", "L12")],
    ["file.ts#L12", item("projects/site/file.ts", "L12")],
  ])("reads %s", (href, expected) => expect(linkedItem(href, places)).toEqual(expected));

  test.each([
    "../../../secret.md",
    "..%2F..%2F..%2Fsecret.md",
    "../../../personal-2/a.md",
    "~/other/a.md",
    "~/../a.md",
    "~",
  ])("keeps %s outside the Nest", (href) => expect(linkedItem(href, places)).toEqual(outside));

  test("a full path elsewhere reads as a path in the Nest, like any missing item", () => {
    expect(linkedItem("/etc/passwd", places)).toEqual(item("etc/passwd"));
  });

  test("reads relative paths from a chat folder outside the Nest", () => {
    const elsewhere = { ...places, folder: "~/code/app" };
    expect(linkedItem("a.md", elsewhere)).toEqual(outside);
    expect(linkedItem("../../nido/nests/personal/a.md", elsewhere)).toEqual(item("a.md"));
    expect(linkedItem("/a.md", elsewhere)).toEqual(item("a.md"));
  });

  test("reads Windows paths", () => {
    const windows = { folder: "C:\\Nest\\projects", nestFolders: ["C:\\Nest"], complete: true };
    expect(linkedItem("C:\\Nest\\a.md", windows)).toEqual(item("a.md"));
    expect(linkedItem("C:%5CNest%5Ca.md", windows)).toEqual(item("a.md"));
    expect(linkedItem("..\\b.ts:7", windows)).toEqual(item("b.ts", "L7"));
    expect(linkedItem("D:/a.md", windows)).toEqual(outside);
    expect(linkedItem("C:/../a.md", windows)).toEqual(outside);
  });
});

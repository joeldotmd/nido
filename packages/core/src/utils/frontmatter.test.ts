import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "./frontmatter.js";

describe("parseFrontmatter", () => {
  test("YAML that can't be read throws on every read, not only the first", () => {
    const text = "---\ntitle: ok\nbroken: [a\n---\nBody\n";
    expect(() => parseFrontmatter(text)).toThrow();
    expect(() => parseFrontmatter(text)).toThrow();
  });

  test("gives the data and the body", () => {
    expect(parseFrontmatter("---\ntitle: ok\n---\nBody\n")).toMatchObject({
      data: { title: "ok" },
      content: "Body\n",
    });
  });

  test("gives an empty frontmatter text for an empty file", () => {
    expect(parseFrontmatter("")).toMatchObject({ data: {}, matter: "", content: "" });
  });
});

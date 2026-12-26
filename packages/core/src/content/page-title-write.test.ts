import { describe, expect, test } from "bun:test";
import { readTitleAndName, withTitleAndName } from "./page-title-write.js";

const id = "0199a00b-2d54-7000-8000-000000000001";
const page = (front: string, body = "# Text\n") => `---\n${front}---\n${body}`;

describe("writing a page's title and name", () => {
  test("changes only the title and name, preserving the inline comment and all other text", () => {
    const text = page(
      `title: Old  # kept\ntags: [a]\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: old\n  role: project\n`,
    );
    expect(withTitleAndName(text, { title: "Trip plan", name: "trip-plan" })).toBe(
      page(
        `title: Trip plan  # kept\ntags: [a]\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: trip-plan\n  role: project\n`,
      ),
    );
  });

  test("adds a title at the top and a name after the ID when there are none", () => {
    const text = page(`nido:\n  schema: nido.page.v1\n  id: ${id}\n`, "Body\n");
    const next = withTitleAndName(text, { title: "Notes", name: "notes" });
    expect(next).toBe(
      page(`title: Notes\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: notes\n`, "Body\n"),
    );
  });

  test("quotes a title YAML would read differently", () => {
    for (const title of ["Q1: plan", "# heading", "true", "12", "- list", "'quoted'", 'say "hi"']) {
      const text = page(`nido:\n  schema: nido.page.v1\n  id: ${id}\n`);
      const next = withTitleAndName(text, { title, name: "x" });
      expect(next).not.toBeNull();
      expect(readTitleAndName(next!)).toEqual({ title, name: "x" });
    }
  });

  test("removes a null title or name", () => {
    const text = page(`title: Old\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: old\n`);
    expect(withTitleAndName(text, { title: null, name: null })).toBe(
      page(`nido:\n  schema: nido.page.v1\n  id: ${id}\n`),
    );
  });

  test("keeps Windows line endings", () => {
    const text = `---\r\nnido:\r\n  schema: nido.page.v1\r\n  id: ${id}\r\n---\r\nBody\r\n`;
    expect(withTitleAndName(text, { title: "Notes", name: "notes" })).toBe(
      `---\r\ntitle: Notes\r\nnido:\r\n  schema: nido.page.v1\r\n  id: ${id}\r\n  name: notes\r\n---\r\nBody\r\n`,
    );
  });

  test("refuses a file with no frontmatter, no nido block or a broken one", () => {
    expect(withTitleAndName("# Text\n", { title: "A", name: "a" })).toBeNull();
    expect(withTitleAndName(page("title: A\n"), { title: "B", name: "b" })).toBeNull();
    expect(withTitleAndName(page("nido: [\n"), { title: "B", name: "b" })).toBeNull();
  });

  test("leaves a name further in alone and refuses when it can't tell", () => {
    const text = page(
      `nido:\n  schema: nido.page.v1\n  id: ${id}\n  properties:\n    name: kept\n`,
    );
    const next = withTitleAndName(text, { title: "T", name: "t" });
    expect(next).not.toBeNull();
    expect(next).toContain("    name: kept");
    expect(readTitleAndName(next!)).toEqual({ title: "T", name: "t" });
  });

  test("keeps the long title and folder name on one line each", () => {
    const title = "A greenhouse plan ".repeat(8).trim();
    const name = "a-greenhouse-plan-".repeat(8).slice(0, -1);
    const text = page(`nido:\n  schema: nido.page.v1\n  id: ${id}\n`);
    const next = withTitleAndName(text, { title, name });
    expect(next).not.toBeNull();
    expect(readTitleAndName(next!)).toEqual({ title, name });
    expect(next!.split("\n").filter((line) => line.includes("greenhouse"))).toHaveLength(2);
  });

  test("replaces a folded YAML title and name without changing neighboring fields", () => {
    const long = "A greenhouse plan ".repeat(8).trim();
    const cut = long.lastIndexOf(" ", 70);
    const text = page(
      `title: >-\n  ${long.slice(0, cut)}\n  ${long.slice(cut + 1)}\ntags: [a]\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: >-\n    a-long\n    name\n  role: project\n`,
    );
    expect(readTitleAndName(text)).toEqual({ title: long, name: "a-long name" });
    expect(withTitleAndName(text, { title: "Greenhouse", name: "greenhouse" })).toBe(
      page(
        `title: Greenhouse\ntags: [a]\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: greenhouse\n  role: project\n`,
      ),
    );
  });

  test("adds `nido.name` without changing `author.name`", () => {
    const text = page(
      `title: Old\nnido:\n  schema: nido.page.v1\n  id: ${id}\nauthor:\n  name: Sam\n`,
    );
    expect(withTitleAndName(text, { title: "New", name: "new" })).toBe(
      page(
        `title: New\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  name: new\nauthor:\n  name: Sam\n`,
      ),
    );
  });
});

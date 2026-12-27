import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { createId } from "../utils/id.js";
import {
  createNidoPageDocument,
  invalidPageMetadataMessage,
  readNidoPageMetadata,
} from "./page-metadata.js";

/** The message for a Page whose frontmatter is `frontmatter`. */
function messageFor(frontmatter: string): string {
  try {
    readNidoPageMetadata(`---\n${frontmatter}\n---\n# Body\n`);
  } catch (error) {
    return invalidPageMetadataMessage(error);
  }
  throw new Error("Expected the metadata to be refused");
}

describe("broken Page metadata in plain words", () => {
  test("an ID that isn't a UUIDv7, or isn't text", () => {
    const expected = "Unable to read this page's metadata: its ID isn't valid.";
    expect(messageFor("nido:\n  schema: nido.page.v1\n  id: not-a-uuid")).toBe(expected);
    expect(messageFor("nido:\n  schema: nido.page.v1\n  id: 12")).toBe(expected);
  });

  test("several problems, each named once", () => {
    expect(messageFor("nido:\n  schema: other\n  id: x\n  role: boss")).toBe(
      "Unable to read this page's metadata: its schema isn't `nido.page.v1`, its ID isn't valid, and its role isn't project, area, resource, or work-item.",
    );
  });

  test("tags, and a nido: value that isn't a list of fields", () => {
    expect(messageFor("nido:\n  schema: nido.page.v1\n  id: x\n  tags: 3")).toContain(
      "its ID isn't valid and its tags aren't a list of names",
    );
    expect(messageFor("nido: hello")).toBe(
      "Unable to read this page's metadata: its `nido:` block isn't a list of fields.",
    );
  });

  test("YAML that can't be read throws every time, not only the first", () => {
    const raw = "---\ntitle: ok\nnido: [a\n---\n# Body\n";
    expect(() => readNidoPageMetadata(raw)).toThrow();
    expect(() => readNidoPageMetadata(raw)).toThrow();
  });

  test("YAML that can't be read names its line", () => {
    expect(messageFor("title: ok\nnido: [a")).toBe(
      "Unable to read this page's metadata: its frontmatter isn't valid YAML (line 3).",
    );
  });

  test("frontmatter that is a single value has no nido: block", () => {
    expect(readNidoPageMetadata("---\nhello\n---\n# Body\n")).toBeNull();
  });

  test("a file error in plain words, without its absolute path, and a path names the file", () => {
    const error = Object.assign(
      new Error("EACCES: permission denied, open '/home/user/nest/notes/page.md'"),
      {
        code: "EACCES",
      },
    );
    expect(invalidPageMetadataMessage(error, "notes/page.md")).toBe(
      "Unable to read the metadata of `notes/page.md`: permission denied.",
    );
  });

  test("another error keeps its own first line", () => {
    expect(invalidPageMetadataMessage(new Error("Odd failure\nmore detail"))).toBe(
      "Unable to read this page's metadata: Odd failure.",
    );
  });

  test("another error's own period isn't doubled, and an empty one still reads", () => {
    expect(invalidPageMetadataMessage(new Error("Something failed."))).toBe(
      "Unable to read this page's metadata: Something failed.",
    );
    expect(invalidPageMetadataMessage(new Error(""))).toBe(
      "Unable to read this page's metadata: it couldn't be read.",
    );
  });

  test("a reason already in words", () => {
    expect(invalidPageMetadataMessage("its frontmatter doesn't end within the first 64 KiB")).toBe(
      "Unable to read this page's metadata: its frontmatter doesn't end within the first 64 KiB.",
    );
  });
});

describe("a new page's file", () => {
  test("keeps a tag that ends with a full-width space", () => {
    const text = createNidoPageDocument(createId(), "Body\n", { tags: ["東京\u3000"] });
    expect(readNidoPageMetadata(text)?.tags).toEqual(["東京\u3000"]);
  });

  test("keeps the line breaks that end a last tag", () => {
    for (const tag of ["東京\n", "東京\n\n", "東京\n\n\n"]) {
      const text = createNidoPageDocument(createId(), "Body\n", { tags: [tag] });
      expect(readNidoPageMetadata(text)?.tags).toEqual([tag]);
    }
  });

  test("has only its own lines, with no YAML end marker", () => {
    const id = createId();
    expect(createNidoPageDocument(id, "Body\n", { tags: ["one"] }, "Plan")).toBe(
      `---\ntitle: Plan\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  tags:\n    - one\n---\nBody\n`,
    );
  });

  test("ends a body with a line break", () => {
    const { content } = parseFrontmatter(createNidoPageDocument(createId(), "Body"));
    expect(content).toBe("Body\n");
  });

  test("keeps a body that starts with a line across the page", () => {
    for (const body of ["---\nBody\n", "---\nmore: 1\n---\nBody\n"]) {
      const { data, content } = parseFrontmatter(createNidoPageDocument(createId(), body));
      expect(Object.keys(data)).toEqual(["nido"]);
      expect(content).toBe(body);
    }
  });

  test("folds a long title at 80 characters", () => {
    const text = createNidoPageDocument(createId(), "", {}, "word ".repeat(40).trim());
    const lines = text.split("\n").slice(0, 5);
    expect(lines[1]).toBe("title: >-");
    expect(lines[2]).toBe(`  ${"word ".repeat(15).trim()}`);
    // Eleven copies of "letter" take 78 characters including indentation.
    // If the list uses four of the 80 characters, only ten copies fit.
    const longer = createNidoPageDocument(createId(), "", {}, "letter ".repeat(40).trim());
    expect(longer.split("\n")[2]).toBe(`  ${"letter ".repeat(11).trim()}`);
  });
});

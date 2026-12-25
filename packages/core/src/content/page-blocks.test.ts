import { describe, expect, test } from "bun:test";
import type { BlockData, LinkTarget, PageBlock } from "./content-contract.js";
import type { LinkReference } from "./link-resolution.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { linkReferences, pageBlocks } from "./page-blocks.js";

/** Every link is "external", carrying what was written, so a test can see which link it was. */
const echo = (link: LinkReference): LinkTarget => ({
  kind: "external",
  href: link.kind === "wiki" ? `[[${link.target}]]` : link.href,
});

function blocksOf(source: string): PageBlock[] {
  return pageBlocks(mdastParser.parse(source, 0), {
    source,
    byteOffset: (offset) => offset,
    linkTarget: echo,
  });
}

function isDataOf<T extends BlockData["type"]>(
  data: BlockData | undefined,
  type: T,
): data is Extract<BlockData, { type: T }> {
  return data?.type === type;
}

function dataOf<T extends BlockData["type"]>(block: PageBlock | undefined, type: T) {
  const data = block?.data;
  if (!isDataOf(data, type)) throw new Error(`Expected a ${type} block, found ${data?.type}`);
  return data;
}

describe("Page blocks", () => {
  test("a table gives its alignment and each cell's inline content", () => {
    const [table] = blocksOf("| a | [b](b.md) |\n|:--|:-:|\n| `c` | |\n");
    expect(dataOf(table, "table")).toMatchObject({
      align: ["left", "center"],
      rows: [
        [
          [{ type: "text", value: "a" }],
          [{ type: "link", link: echo({ kind: "markdown", href: "b.md", title: null }) }],
        ],
        [[{ type: "code", value: "c" }], []],
      ],
    });
  });

  test("a `<br>` in a table cell is a line break, in any form; in code and in a paragraph it isn't", () => {
    const [table, paragraph] = blocksOf(
      "| a |\n|---|\n| x<br>y<BR/>z<br />w `c<br>d` *e<br>f* |\n\nx<br>y\n",
    );
    const cell = dataOf(table, "table").rows[1]![0]!;
    expect(cell.map((item) => item.type)).toEqual([
      "text",
      "break",
      "text",
      "break",
      "text",
      "break",
      "text",
      "code",
      "text",
      "emphasis",
    ]);
    expect(cell[7]).toMatchObject({ type: "code", value: "c<br>d" });
    expect(cell[9]).toMatchObject({
      children: [{ type: "text" }, { type: "break" }, { type: "text" }],
    });
    expect(dataOf(paragraph, "paragraph").inline.map((item) => item.type)).toEqual([
      "text",
      "html",
      "text",
    ]);
  });

  test("a table says whether it can be edited", () => {
    const [plain, long] = blocksOf(
      "| a | b |\n|---|---|\n| 1 |\n\n# h\n\n| a |\n|---|\n| 1 | 2 |\n",
    ).filter((block) => block.data.type === "table");
    expect(dataOf(plain, "table").editable).toBe(true);
    expect(dataOf(long, "table").editable).toBe(true);
  });

  test("a row longer than the header gives the table a column, with a blank header cell", () => {
    const [table] = blocksOf("| a |\n|:-:|\n| 1 | 2 |\n| 3 |\n");
    const data = dataOf(table, "table");
    expect(data.align).toEqual(["center", null]);
    expect(data.rows.map((row) => row.length)).toEqual([2, 2, 2]);
    expect(data.rows[0]![1]).toEqual([]);
  });

  test("a short row is filled out with empty cells, so the table is a full grid", () => {
    const [table] = blocksOf("| a | b | c |\n|---|---|---|\n| 1 |\n| 2 | 3 | 4 | 5 |\n");
    const data = dataOf(table, "table");
    expect(data.rows.map((row) => row.length)).toEqual([4, 4, 4]);
    expect(data.rows[1]!.slice(1)).toEqual([[], [], []]);
    expect(data.rows[0]![3]).toEqual([]);
  });

  test("stray empty cells past the last column with text aren't the table's", () => {
    const [table] = blocksOf("| a | b |\n|---|---|\n| 1 | 2 | x | |\n| 3 | 4 | | |\n");
    const data = dataOf(table, "table");
    expect(data.align).toHaveLength(3);
    expect(data.rows.map((row) => row.length)).toEqual([3, 3, 3]);
  });

  test("a link's inline gives its target, not where the target is written", () => {
    const [paragraph] = blocksOf("[a](a.md) ![b](b.png) [[c]]\n");
    const inline = dataOf(paragraph, "paragraph").inline;
    expect(inline.filter((item) => "targetRange" in item)).toEqual([]);
  });

  test("a link gives its title as written too, a hidden `nido:` one included", () => {
    const id = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";
    const [paragraph] = blocksOf(`[a](a.md "nido:${id}") [b](b.md "Bee") [c](c.md)\n`);
    const titles = dataOf(paragraph, "paragraph").inline.flatMap((item) =>
      item.type === "link" ? [[item.title, item.rawTitle]] : [],
    );
    expect(titles).toEqual([
      [null, `nido:${id}`],
      ["Bee", "Bee"],
      [null, null],
    ]);
  });

  test("a list says which marker it uses, in a quote and after an ID comment too", () => {
    const id = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";
    const markers = (source: string) =>
      blocksOf(source).flatMap((block) =>
        [block, ...block.children].flatMap((inner) =>
          inner.data.type === "list" ? [inner.data.marker] : [],
        ),
      );
    expect(markers("- a\n\n* b\n\n+ c\n\n1. d\n\n3) e\n")).toEqual(["-", "*", "+", ".", ")"]);
    expect(markers(`> 10. a\n\n<!-- nido:block-id=${id} -->\n  * b\n`)).toEqual([".", "*"]);
  });

  test("a list item's first paragraph is its inline content, and other blocks are children", () => {
    const [list] = blocksOf("- [x] done\n\n  more\n-\n- ```\n  code\n  ```\n");
    const items = list!.children;
    expect(dataOf(items[0], "list-item")).toMatchObject({
      checked: true,
      inline: [{ value: "done" }],
    });
    expect(items[0]!.children.map((child) => [child.key, child.data.type])).toEqual([
      ["b0.0.0", "paragraph"],
    ]);
    expect(dataOf(items[1], "list-item")).toEqual({ type: "list-item", checked: null, inline: [] });
    expect(dataOf(items[2], "list-item").inline).toEqual([]);
    expect(items[2]!.children.map((child) => child.data.type)).toEqual(["code"]);
  });

  test("an item holding only a task box is an empty task, and an escaped box stays text", () => {
    const items = (source: string) =>
      blocksOf(source).flatMap((block) =>
        (block.data.type === "quote" ? block.children[0]! : block).children.map((item) => ({
          data: item.data,
          children: item.children.map((child) => child.data.type),
        })),
      );
    const empty = (checked: boolean, children: BlockData["type"][] = []) => ({
      data: { type: "list-item" as const, checked, inline: [] },
      children,
    });
    expect(items("- [ ]\n- [ ] \r\n- [x]\n- [X]\n  - a\n")).toEqual([
      empty(false),
      empty(false),
      empty(true),
      empty(true, ["list"]),
    ]);
    expect(items("> - [ ]\n")).toEqual([empty(false)]);
    expect(items("- \\[ ]\n-\n  [ ]\n").map(({ data }) => data)).toEqual([
      { type: "list-item", checked: null, inline: [expect.objectContaining({ value: "[ ]" })] },
      { type: "list-item", checked: null, inline: [expect.objectContaining({ value: "[ ]" })] },
    ]);
  });

  test("links in a callout's title and a heading are resolved, and a heading's anchor uses their text", () => {
    const [callout, heading] = blocksOf(
      "> [!TIP] See [[guide|the guide]]\n> Body\n\n# A [link](x.md) and ![an image](i.png)\n",
    );
    expect(dataOf(callout, "callout").title[1]).toMatchObject({
      type: "wiki-link",
      link: { kind: "external", href: "[[guide]]" },
    });
    expect(dataOf(heading, "heading")).toMatchObject({
      anchor: "a-link-and-an-image",
      inline: [
        {},
        { type: "link", link: { href: "x.md" } },
        {},
        { type: "image", link: { href: "i.png" } },
      ],
    });
  });

  test("links inside blocks shown as source aren't collected, but those in a closed fence's content are", () => {
    const source =
      ":::{note}\n[a](a.md)\n:::\n\n<p>[b](b.md)</p>\n\n[c](c.md)\n\n:::{math}\n[e](e.md)\n:::\n\n:::{figure}\n:target: [f](f.md)\n\nBody\n:::\n\n:::{open}\n[d](d.md)\n";
    const parsed = mdastParser.parse(source, 0);
    expect(linkReferences(parsed, source)).toEqual([
      { kind: "markdown", href: "a.md", title: null },
      { kind: "markdown", href: "c.md", title: null },
    ]);
  });
});

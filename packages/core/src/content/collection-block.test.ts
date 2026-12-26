import { describe, expect, test } from "bun:test";
import {
  collectionBlocks,
  collectionBlockText,
  renamedInBlockViews,
  withBlockViews,
  type CollectionBlock,
} from "./collection-block.js";

const PAGE = [
  "---",
  "title: Home",
  "---",
  "Some text.",
  "",
  '<!-- nido:collection views="This week, Board" -->',
  "[Tasks](Tasks/page.md)",
  "",
  "More text.",
  "",
].join("\n");

/** The block's marker line and link as written, for reading a test at a glance. */
function written(text: string, block: CollectionBlock) {
  return {
    marker: text.slice(block.marker.start, block.marker.end),
    views: block.views,
    link: block.link && text.slice(block.link.range.start, block.link.range.end),
  };
}

const read = (text: string) => collectionBlocks(text)!.map((block) => written(text, block));

describe("reading a collection block", () => {
  test("reads the marker, its views in order, and the link under it", () => {
    const [block] = collectionBlocks(PAGE)!;
    expect(written(PAGE, block!)).toEqual({
      marker: '<!-- nido:collection views="This week, Board" -->',
      views: ["This week", "Board"],
      link: "[Tasks](Tasks/page.md)",
    });
    expect(block!.link!.reference).toEqual({
      kind: "markdown",
      href: "Tasks/page.md",
      title: null,
    });
  });

  test("a marker with no views shows every view; a wiki link counts too", () => {
    expect(read("<!-- nido:collection -->\n[[Tasks]]\n")).toEqual([
      { marker: "<!-- nido:collection -->", views: null, link: "[[Tasks]]" },
    ]);
    expect(collectionBlocks("<!-- nido:collection -->\n[[Tasks]]\n")![0]!.link!.reference).toEqual({
      kind: "wiki",
      target: "Tasks",
    });
  });

  test("spaces around the names and an empty name are left out", () => {
    expect(read('<!--nido:collection   views=" Board ,, All "-->\n[T](T/page.md)\n')).toEqual([
      {
        marker: '<!--nido:collection   views=" Board ,, All "-->',
        views: ["Board", "All"],
        link: "[T](T/page.md)",
      },
    ]);
  });

  test("spaces after `-->`, or a marker indented as a paragraph may be, still make a block", () => {
    expect(read('<!-- nido:collection views="Board" -->  \n[T](T/page.md)\n')).toEqual([
      {
        marker: '<!-- nido:collection views="Board" -->',
        views: ["Board"],
        link: "[T](T/page.md)",
      },
    ]);
    expect(read('   <!-- nido:collection views="Board" -->\t\n  [T](T/page.md)\n')).toEqual([
      {
        marker: '<!-- nido:collection views="Board" -->',
        views: ["Board"],
        link: "[T](T/page.md)",
      },
    ]);
  });

  test("`views` with no names in it shows every view, as a marker without it does", () => {
    for (const marker of [
      '<!-- nido:collection views="" -->',
      '<!-- nido:collection views=" , " -->',
    ]) {
      expect(read(`${marker}\n[T](T/page.md)\n`)).toEqual([
        { marker, views: null, link: "[T](T/page.md)" },
      ]);
    }
  });

  test("a marker with no link right under it has none, so it shows as written", () => {
    const cases = [
      "<!-- nido:collection -->\n",
      "<!-- nido:collection -->\n\n[Tasks](Tasks/page.md)\n",
      "<!-- nido:collection -->\nSee [Tasks](Tasks/page.md)\n",
      "<!-- nido:collection -->\n[Tasks](Tasks/page.md) and [Docs](Docs/page.md)\n",
      "<!-- nido:collection -->\n[Tasks](Tasks/page.md)\nmore text\n",
      "<!-- nido:collection -->\n![Chart](chart.png)\n",
    ];
    for (const text of cases) {
      expect(collectionBlocks(text)!.map((block) => block.link)).toEqual([null]);
    }
  });

  test("Windows line ends, and a block in a quote", () => {
    const crlf = "<!-- nido:collection -->\r\n[Tasks](Tasks/page.md)\r\n";
    expect(read(crlf)).toEqual([
      { marker: "<!-- nido:collection -->", views: null, link: "[Tasks](Tasks/page.md)" },
    ]);
    const nested = "> <!-- nido:collection -->\n> [Tasks](Tasks/page.md)\n";
    expect(read(nested)).toEqual([
      { marker: "<!-- nido:collection -->", views: null, link: "[Tasks](Tasks/page.md)" },
    ]);
  });

  test("a block ID on the line above stays out of the marker", () => {
    const text =
      "<!-- nido:block-id=0192f0c8-7b1a-7c3e-9d2f-0123456789ab -->\n<!-- nido:collection -->\n[T](T/page.md)\n";
    expect(read(text)).toEqual([
      { marker: "<!-- nido:collection -->", views: null, link: "[T](T/page.md)" },
    ]);
  });

  test("other comments, other markers, code and frontmatter aren't blocks", () => {
    const text = [
      "---",
      "note: <!-- nido:collection -->",
      "---",
      "<!-- nido:collections -->",
      "[A](A/page.md)",
      "",
      "<!-- nido:block-id=0192f0c8-7b1a-7c3e-9d2f-0123456789ab -->",
      "Text",
      "",
      "```",
      "<!-- nido:collection -->",
      "[B](B/page.md)",
      "```",
      "",
      "    <!-- nido:collection -->",
      "",
      "<!-- nido:collection --> trailing",
      "[C](C/page.md)",
      "",
    ].join("\n");
    expect(collectionBlocks(text)).toEqual([]);
  });

  test("two blocks in one page, in order", () => {
    const text = `${PAGE}<!-- nido:collection views="All" -->\n[Docs](Docs/page.md)\n`;
    expect(read(text).map((block) => block.views)).toEqual([["This week", "Board"], ["All"]]);
  });
});

describe("changing a block's views", () => {
  test("rewrites the marker line alone", () => {
    const [block] = collectionBlocks(PAGE)!;
    expect(withBlockViews(PAGE, block!, ["Board", "Done"])).toBe(
      PAGE.replace('views="This week, Board"', 'views="Board, Done"'),
    );
  });

  test("no views takes the list out, and a marker without one gets it", () => {
    const [block] = collectionBlocks(PAGE)!;
    const all = withBlockViews(PAGE, block!, null);
    expect(all).toBe(PAGE.replace(' views="This week, Board"', ""));
    const [bare] = collectionBlocks(all)!;
    expect(withBlockViews(all, bare!, ["Board"])).toBe(PAGE.replace("This week, Board", "Board"));
  });

  test("keeps a marker's own spacing, other settings and Windows line ends", () => {
    const text = '<!--nido:collection  views="A" height="300"-->\r\n[T](T/page.md)\r\n';
    const [block] = collectionBlocks(text)!;
    expect(withBlockViews(text, block!, ["B", "A"])).toBe(
      '<!--nido:collection  views="B, A" height="300"-->\r\n[T](T/page.md)\r\n',
    );
    expect(withBlockViews(text, block!, null)).toBe(
      '<!--nido:collection height="300"-->\r\n[T](T/page.md)\r\n',
    );
  });

  test("keeps the spaces around an indented marker", () => {
    const text = '  <!-- nido:collection views="Board" -->  \n  [T](T/page.md)\n';
    const [block] = collectionBlocks(text)!;
    expect(withBlockViews(text, block!, ["Cards"])).toBe(
      '  <!-- nido:collection views="Cards" -->  \n  [T](T/page.md)\n',
    );
  });

  test("refuses a name a view can't have", () => {
    const [block] = collectionBlocks(PAGE)!;
    for (const name of ["A, B", 'say "hi"', "a --> b", " ", "two\nlines"]) {
      expect(() => withBlockViews(PAGE, block!, [name])).toThrow(RangeError);
    }
  });

  test("a renamed view takes its new name in the list; a removed one leaves it", () => {
    expect(renamedInBlockViews(["This week", "Board"], { rename: "Board", to: "Cards" })).toEqual([
      "This week",
      "Cards",
    ]);
    expect(renamedInBlockViews(["This week", "Board"], { remove: "Board" })).toEqual(["This week"]);
    // The list's last view gone: the block shows every view, not none.
    expect(renamedInBlockViews(["Board"], { remove: "Board" })).toBeNull();
    // A name the list already has isn't listed twice.
    expect(renamedInBlockViews(["Cards", "Board"], { rename: "Board", to: "Cards" })).toEqual([
      "Cards",
    ]);
    // Names differ by case, as views' names do.
    expect(renamedInBlockViews(["board"], { rename: "Board", to: "Cards" })).toEqual(["board"]);
  });
});

describe("writing a new block", () => {
  test("is the marker, then a link to the Collection's page.md with its title", () => {
    expect(
      collectionBlockText({ views: ["This week", "Board"], title: "Tasks", from: "", to: "Tasks" }),
    ).toBe('<!-- nido:collection views="This week, Board" -->\n[Tasks](Tasks/page.md)');
    expect(
      collectionBlockText({
        views: null,
        title: "Sprint [2] *now*",
        from: "Notes/Week",
        to: "Work/My Tasks",
      }),
    ).toBe("<!-- nido:collection -->\n[Sprint \\[2\\] \\*now\\*](../../Work/My%20Tasks/page.md)");
  });

  test("a folder name that starts like a web address still gets a link to the folder", () => {
    const link = (from: string, to: string) =>
      collectionBlockText({ views: null, title: "Plans", from, to }).split("\n")[1];
    expect(link("", "Q3: Plans")).toBe("[Plans](./Q3:%20Plans/page.md)");
    expect(link("Work", "Work/Q3: Plans")).toBe("[Plans](./Q3:%20Plans/page.md)");
    // These can't be read as a web address, so they stay as they are.
    expect(link("Work", "Q3: Plans")).toBe("[Plans](../Q3:%20Plans/page.md)");
    expect(link("", "10:30 standup")).toBe("[Plans](10:30%20standup/page.md)");
  });

  test("reads back as the block it writes", () => {
    const text = collectionBlockText({ views: ["Board"], title: "Tasks", from: "a", to: "a/b c" });
    expect(read(`${text}\n`)).toEqual([
      {
        marker: '<!-- nido:collection views="Board" -->',
        views: ["Board"],
        link: "[Tasks](b%20c/page.md)",
      },
    ]);
  });
});

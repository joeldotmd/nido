import { describe, expect, test } from "bun:test";
import type { EditBlock, PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { readDocument } from "../page-edit/start-document.js";
import { KeepBoth, KeepBothError } from "./keep-both.js";
import { lineUpPage } from "./line-up.js";
import { MergePlaces } from "./merge-places.js";
import { mergePageEdits, type PageMergeResult } from "./merge-page-edits.js";

const options = { parser: mdastParser };

function merged(start: string, current: string, ...edits: PageEdit[]) {
  const result = mergePageEdits(start, current, edits, options);
  if (!result.ok) throw new Error(`Refused: ${JSON.stringify(result.refused)}`);
  return result;
}

const text = (value: string) => [{ type: "text" as const, value }];

const paragraph = (value: string, continues: string | null = null): EditBlock => ({
  kind: "new",
  data: { type: "paragraph", inline: text(value) },
  continues,
  children: [],
});

const item = (
  value: string,
  continues: string | null = null,
  children: EditBlock[] = [],
  checked: boolean | null = null,
): EditBlock => ({
  kind: "new",
  data: { type: "list-item", checked, inline: text(value) },
  continues,
  children,
});

const keep = (key: string): EditBlock => ({ kind: "keep", key });

const edit = (
  parent: string | null,
  from: number,
  to: number,
  ...blocks: EditBlock[]
): PageEdit => ({
  parent,
  from,
  to,
  blocks,
});

/** My text for block `key` at the top level, its place `index`. */
const retype = (index: number, value: string) =>
  edit(null, index, index + 1, paragraph(value, `b${index}`));

describe("mergePageEdits: the file didn't change", () => {
  test("my edits apply as they would without a merge", () => {
    const result = merged("a\n\nb\n", "a\n\nb\n", retype(1, "B"));
    expect(result.text).toBe("a\n\nB\n");
    expect(result.report).toEqual({
      fromOutside: false,
      keptBoth: [],
      kept: [],
      keptAgainstDelete: [],
      tableRows: [],
      strayCellsDropped: 0,
    });
  });

  test("an edit that doesn't fit the start text is refused, whatever the file is now", () => {
    const result: PageMergeResult = mergePageEdits("a\n", "a\n\nb\n", [edit(null, 0, 3)], options);
    expect(result.ok).toBe(false);
  });
});

describe("mergePageEdits: my edit's place is unchanged outside", () => {
  test("my edit applies, after blocks added and changed elsewhere", () => {
    const result = merged("a\n\nb\n\nc\n", "new\n\na\n\nb\n\nC\n", retype(1, "B"));
    expect(result.text).toBe("new\n\na\n\nB\n\nC\n");
    expect(result.report).toEqual({
      fromOutside: true,
      keptBoth: [],
      kept: [],
      keptAgainstDelete: [],
      tableRows: [],
      strayCellsDropped: 0,
    });
  });

  test("an insert goes after the block it followed", () => {
    expect(merged("a\n\nb\n", "top\n\na\n\nb\n", edit(null, 1, 1, paragraph("mine"))).text).toBe(
      "top\n\na\n\nmine\n\nb\n",
    );
  });

  test("an ID written into the frontmatter after the read still merges", () => {
    const id = "0192f0c8-7b1a-7c3e-9d2f-0123456789ab";
    expect(merged("a\n\nb\n", `---\nid: ${id}\n---\na\n\nb\n`, retype(1, "B")).text).toBe(
      `---\nid: ${id}\n---\na\n\nB\n`,
    );
  });

  test("an item's text in a list that got an item elsewhere", () => {
    expect(merged("- a\n- b\n", "- a\n- b\n- c\n", edit("b0", 1, 2, item("B", "b0.1"))).text).toBe(
      "- a\n- B\n- c\n",
    );
  });
});

describe("mergePageEdits: my edit goes where the piece is now", () => {
  test("a paragraph moved elsewhere takes my edit where it is", () => {
    expect(merged("a\n\nb\n\nc\n", "b\n\na\n\nc\n", retype(1, "B")).text).toBe("B\n\na\n\nc\n");
  });
});

describe("mergePageEdits: the same block changed on both sides", () => {
  test("different words: one merged block, silently", () => {
    const result = merged(
      "The quick brown fox.\n",
      "The quick brown cat.\n",
      retype(0, "The slow brown fox."),
    );
    expect(result.text).toBe("The slow brown cat.\n");
    expect(result.report.keptBoth).toEqual([]);
  });

  test("the same words: both kept, mine right after theirs, and reported", () => {
    const result = merged("Ship on Monday.\n", "Ship on Friday.\n", retype(0, "Ship on Tuesday."));
    expect(result.text).toBe("Ship on Friday.\n\nShip on Tuesday.\n");
    expect(result.report.keptBoth).toEqual([{ theirs: ["b0"], mine: ["b1"] }]);
  });

  test("two blocks next to each other, the same words: each kept beside its own", () => {
    // The Page sends blocks changed next to each other as one edit.
    const result = merged(
      "One is at eight.\n\nTwo is at nine.\n",
      "One is at six.\n\nTwo is at noon.\n",
      edit(null, 0, 2, paragraph("One is at seven.", "b0"), paragraph("Two is at ten.", "b1")),
    );
    expect(result.text).toBe(
      "One is at six.\n\nOne is at seven.\n\nTwo is at noon.\n\nTwo is at ten.\n",
    );
    expect(result.report.keptBoth).toEqual([
      { theirs: ["b0"], mine: ["b1"] },
      { theirs: ["b2"], mine: ["b3"] },
    ]);
    expect(result.report.kept).toEqual([]);
  });

  test("three blocks next to each other: each kept beside its own", () => {
    const result = merged(
      "intro\n\nOne is at eight.\n\nTwo is at nine.\n\nThree is at five.\n\nend\n",
      "intro\n\nOne is at six.\n\nTwo is at noon.\n\nThree is at four.\n\nend\n",
      edit(
        null,
        1,
        4,
        paragraph("One is at seven.", "b1"),
        paragraph("Two is at ten.", "b2"),
        paragraph("Three is at three.", "b3"),
      ),
    );
    expect(result.text).toBe(
      "intro\n\nOne is at six.\n\nOne is at seven.\n\nTwo is at noon.\n\nTwo is at ten.\n\n" +
        "Three is at four.\n\nThree is at three.\n\nend\n",
    );
    expect(result.report.keptBoth).toEqual([
      { theirs: ["b1"], mine: ["b2"] },
      { theirs: ["b3"], mine: ["b4"] },
      { theirs: ["b5"], mine: ["b6"] },
    ]);
    expect(result.report.kept).toEqual([]);
  });

  test("two items next to each other, the same words: each kept beside its own", () => {
    const result = merged(
      "- One is at eight.\n- Two is at nine.\n",
      "- One is at six.\n- Two is at noon.\n",
      edit("b0", 0, 2, item("One is at seven.", "b0.0"), item("Two is at ten.", "b0.1")),
    );
    expect(result.text).toBe(
      "- One is at six.\n- One is at seven.\n- Two is at noon.\n- Two is at ten.\n",
    );
    expect(result.report.keptBoth).toEqual([
      { theirs: ["b0.0"], mine: ["b0.1"] },
      { theirs: ["b0.2"], mine: ["b0.3"] },
    ]);
    expect(result.report.kept).toEqual([]);
  });

  test("two blocks next to each other, different words: each kept beside its own, not merged", () => {
    // Which block each became isn't certain, so mine is never merged into one.
    const result = merged(
      "The quick fox.\n\nThe brown dog.\n",
      "The quick cat.\n\nThe brown cow.\n",
      edit(null, 0, 2, paragraph("The slow fox.", "b0"), paragraph("The black dog.", "b1")),
    );
    expect(result.text).toBe(
      "The quick cat.\n\nThe slow fox.\n\nThe brown cow.\n\nThe black dog.\n",
    );
    expect(result.report.keptBoth).toEqual([
      { theirs: ["b0"], mine: ["b1"] },
      { theirs: ["b2"], mine: ["b3"] },
    ]);
  });

  test("a line gone and another come next to mine: mine kept quietly, no block named", () => {
    // Ben's line now holds Cara's place, so which block mine is beside isn't sure.
    const start =
      "Call Anna about the budget on Monday.\n\nCall Ben about the budget on Tuesday.\n";
    const current =
      "Call Ben about the budget on Friday.\n\nCall Cara about the budget on Tuesday.\n";
    const ben = merged(start, current, retype(1, "Call Ben about the new budget on Tuesday."));
    expect(ben.text).toBe(`Call Ben about the new budget on Tuesday.\n\n${current}`);
    expect(ben.report.keptBoth).toEqual([]);
    expect(ben.report.kept).toEqual(["b0"]);
    const anna = merged(start, current, retype(0, "Call Anna about the new budget on Monday."));
    expect(anna.text).toBe(`Call Anna about the new budget on Monday.\n\n${current}`);
    expect(anna.report.keptBoth).toEqual([]);
    expect(anna.report.kept).toEqual(["b0"]);
  });

  test("an item or a task gone and another come next to mine: mine kept quietly", () => {
    for (const box of ["", "[ ] "]) {
      const start = `- ${box}Call Anna on Monday\n- ${box}Call Ben on Tuesday\n`;
      const current = `- ${box}Call Ben on Friday\n- ${box}Call Cara on Tuesday\n`;
      const checked = box === "" ? null : false;
      const result = merged(
        start,
        current,
        edit("b0", 1, 2, item("Call Ben soon on Tuesday", "b0.1", [], checked)),
      );
      expect(result.text).toBe(`- ${box}Call Ben soon on Tuesday\n${current}`);
      expect(result.report.keptBoth).toEqual([]);
      // My item now comes first in the existing list, so its key is the first child's.
      expect(result.report.kept).toEqual(["b0.0"]);
    }
  });

  test("one neighbor surely theirs, the next not: all kept quietly, in my order", () => {
    // Pairing only the first would write my second above my first.
    const start = "One is at eight in the hall.\n\nTwo is at nine in the yard.\n";
    const current = "One is at six in the hall.\n\nLunch moved, bring water.\n";
    const one = paragraph("One is at seven in the hall.", "b0");
    const two = paragraph("Two is at half past nine in the yard.", "b1");
    const mine = "One is at seven in the hall.\n\nTwo is at half past nine in the yard.\n";
    for (const edits of [
      [edit(null, 0, 2, one, two)],
      [edit(null, 0, 1, one), edit(null, 1, 2, two)],
    ]) {
      const result = merged(start, current, ...edits);
      expect(result.text).toBe(`${mine}\n${current}`);
      expect(result.report.keptBoth).toEqual([]);
      expect(result.report.kept).toEqual(["b0", "b1"]);
    }
    const list = merged(
      "- One is at eight in the hall.\n- Two is at nine in the yard.\n",
      "- One is at six in the hall.\n- Lunch moved, bring water.\n",
      edit(
        "b0",
        0,
        2,
        item("One is at seven in the hall.", "b0.0"),
        item("Two is at half past nine in the yard.", "b0.1"),
      ),
    );
    expect(list.text.indexOf("One is at seven")).toBeLessThan(list.text.indexOf("half past nine"));
    expect(list.report.keptBoth).toEqual([]);
  });

  test("twenty long neighbors changed on both sides: each kept beside its own", () => {
    const words = (index: number, day: string) =>
      Array.from({ length: 300 }, (_, at) => `w${index}x${at}`).join(" ") + ` on ${day}.`;
    const start = Array.from({ length: 20 }, (_, index) => words(index, "Monday")).join("\n\n");
    const current = Array.from({ length: 20 }, (_, index) => words(index, "Friday")).join("\n\n");
    const edits = Array.from({ length: 20 }, (_, index) => retype(index, words(index, "Tuesday")));
    const result = merged(`${start}\n`, `${current}\n`, ...edits);
    expect(result.report.keptBoth).toEqual(
      Array.from({ length: 20 }, (_, index) => ({
        theirs: [`b${index * 2}`],
        mine: [`b${index * 2 + 1}`],
      })),
    );
    expect(result.report.kept).toEqual([]);
  });

  test("two blocks next to each other, as two edits: each kept beside its own", () => {
    const result = merged(
      "One is at eight.\n\nTwo is at nine.\n",
      "One is at six.\n\nTwo is at noon.\n",
      retype(0, "One is at seven."),
      retype(1, "Two is at ten."),
    );
    expect(result.report.keptBoth).toEqual([
      { theirs: ["b0"], mine: ["b1"] },
      { theirs: ["b2"], mine: ["b3"] },
    ]);
  });

  test("an item turned into a task elsewhere while I edited its text: one task with my text", () => {
    expect(
      merged("- buy milk\n", "- [ ] buy milk\n", edit("b0", 0, 1, item("buy oat milk", "b0.0")))
        .text,
    ).toBe("- [ ] buy oat milk\n");
  });

  test("identical paragraphs: whichever twin takes my edit, nothing is lost", () => {
    const result = merged("x\n\nx\n", "x\n\nmiddle\n\nx\n", retype(1, "y"));
    expect(result.text.match(/^x$/gmu)?.length).toBe(1);
    expect(result.text).toContain("y");
    expect(result.text).toContain("middle");
  });
});

describe("mergePageEdits: both sides edit a paragraph and one side adds another nearby", () => {
  const start = "One is at eight.\n\nBetween.\n\nEnd.\n";
  const mine = paragraph("One is at seven.", "b0");

  test("keeps both versions together after the new paragraph, theirs first", () => {
    const current = "Top note.\n\nOne is at six.\n\nBetween.\n\nEnd.\n";
    const result = merged(start, current, edit(null, 0, 1, mine));
    expect(result.text).toBe(
      "Top note.\n\nOne is at six.\n\nOne is at seven.\n\nBetween.\n\nEnd.\n",
    );
    expect(result.report.keptBoth).toEqual([{ theirs: ["b1"], mine: ["b2"] }]);
    expect(result.report.kept).toEqual([]);
  });

  test("keeps both versions together before the new paragraph, theirs first", () => {
    const current = "One is at six.\n\nBelow note.\n\nBetween.\n\nEnd.\n";
    const result = merged(start, current, edit(null, 0, 1, mine));
    expect(result.text).toBe(
      "One is at six.\n\nOne is at seven.\n\nBelow note.\n\nBetween.\n\nEnd.\n",
    );
    expect(result.report.keptBoth).toEqual([{ theirs: ["b0"], mine: ["b1"] }]);
  });
});

describe("mergePageEdits: my block's piece is gone outside", () => {
  test("deleted outside: my edited block stays where it was, reported", () => {
    const result = merged("a\n\nb\n\nc\n", "a\n\nc\n", retype(1, "B"));
    expect(result.text).toBe("a\n\nB\n\nc\n");
    expect(result.report.kept).toEqual(["b1"]);
  });

  test("I deleted a block changed outside: theirs stays, reported", () => {
    const result = merged("a\n\nb\n\nc\n", "a\n\nb2\n\nc\n", edit(null, 1, 2));
    expect(result.text).toBe("a\n\nb2\n\nc\n");
    expect(result.report.keptAgainstDelete).toEqual(["b1"]);
  });

  test("blocks kept against my delete are reported by their keys in the merged text", () => {
    // `a` goes; `b`, changed outside, stays, now second after the block added at the top.
    const result = merged("a\n\nb\n\nc\n", "new\n\na\n\nB\n\nc\n", edit(null, 0, 2));
    expect(result.text).toBe("new\n\nB\n\nc\n");
    expect(result.report.keptAgainstDelete).toEqual(["b1"]);
    // In a list I deleted whole, only the item changed outside stays.
    const list = merged("- a\n- b\n\nend\n", "- a\n- B\n\nend\n", edit(null, 0, 1));
    expect(list.text).toBe("- B\n\nend\n");
    expect(list.report.keptAgainstDelete).toEqual(["b0.0"]);
  });

  test("I deleted a block unchanged outside: it goes", () => {
    expect(merged("a\n\nb\n\nc\n", "a\n\nb\n\nC\n", edit(null, 1, 2)).text).toBe("a\n\nC\n");
  });

  test("I deleted a block moved elsewhere, unchanged: it goes where it is now", () => {
    expect(merged("a\n\nb\n\nc\n", "a\n\nc\n\nb\n", edit(null, 1, 2)).text).toBe("a\n\nc\n");
    const deep = "- a\n- b\n  - n\n\nend\n";
    expect(merged(deep, "- b\n  - n\n- a\n\nend\n", edit("b0", 1, 2)).text).toBe("- a\n\nend\n");
  });

  test("I deleted an item moved elsewhere with a nested item changed: theirs stays", () => {
    const deep = "- a\n- b\n  - n\n\nend\n";
    const current = "- b\n  - N\n- a\n\nend\n";
    expect(merged(deep, current, edit("b0", 1, 2)).text).toBe(current);
  });

  test("past the lining up's limit, a delete of a block unchanged outside still applies", () => {
    const result = mergePageEdits("a\n\nb\n\nc\n", "a\n\nb\n\nC\n", [edit(null, 1, 2)], {
      ...options,
      maxChanges: 0,
    });
    if (!result.ok) throw new Error("refused");
    expect(result.text).toBe("a\n\nC\n");
  });
});

describe("mergePageEdits: what came in inside my place elsewhere stays", () => {
  test("a task ticked while a task was added under it: ticked, with their task", () => {
    const result = merged(
      "- [ ] a\n- [ ] b\n",
      "- [ ] a\n  - [ ] sub\n- [ ] b\n",
      edit("b0", 0, 1, item("a", "b0.0", [], true)),
    );
    expect(result.text).toBe("- [x] a\n  - [ ] sub\n- [ ] b\n");
  });

  test("an item's text changed while a block was added under it: my text, their block", () => {
    expect(
      merged("- a\n- b\n", "- a\n\n  more\n\n- b\n", edit("b0", 0, 1, item("A", "b0.0"))).text,
    ).toBe("- A\n\n  more\n\n- b\n");
    // Keeping my item's child, while a second child was added.
    expect(
      merged(
        "- a\n  - c1\n- b\n",
        "- a\n  - c1\n  - c2\n- b\n",
        edit("b0", 0, 1, item("A", "b0.0", [keep("b0.0.0")])),
      ).text,
    ).toBe("- A\n  - c1\n  - c2\n- b\n");
  });

  test("I deleted an item that got a block under it elsewhere: it stays, reported", () => {
    const result = merged("- a\n- b\n", "- a\n  - n\n- b\n", edit("b0", 0, 1));
    expect(result.text).toBe("- a\n  - n\n- b\n");
    expect(result.report.keptAgainstDelete).toEqual(["b0.0"]);
  });

  test("I deleted a list or a quote that got a block elsewhere: only my blocks go", () => {
    expect(merged("- a\n- b\n\nx\n", "- a\n- b\n- c\n\nx\n", edit(null, 0, 1)).text).toBe(
      "- c\n\nx\n",
    );
    expect(merged("> p\n\nx\n", "> p\n>\n> q\n\nx\n", edit(null, 0, 1)).text).toBe("> q\n\nx\n");
  });

  test("I turned a list or a quote that got a block elsewhere into a paragraph: both stay", () => {
    const list = merged(
      "- a\n- b\n\nx\n",
      "- a\n- b\n- c\n\nx\n",
      edit(null, 0, 1, paragraph("a b")),
    );
    expect(list.text).toBe("- a\n- b\n- c\n\na b\n\nx\n");
    expect(list.report.keptBoth).toEqual([{ theirs: ["b0"], mine: ["b1"] }]);
    const quote = merged("> p\n\nx\n", "> p\n>\n> q\n\nx\n", edit(null, 0, 1, paragraph("p")));
    expect(quote.text).toBe("> p\n>\n> q\n\np\n\nx\n");
  });

  test("a list I moved whole that got an item elsewhere moves with their item", () => {
    expect(
      merged("x\n\n- a\n- b\n", "x\n\n- a\n- b\n- c\n", edit(null, 0, 2, keep("b1"), keep("b0")))
        .text,
    ).toBe("- a\n- b\n- c\n\nx\n");
  });
});

describe("mergePageEdits: anything else keeps both", () => {
  test("a several-for-several place keeps both", () => {
    // I split one paragraph in two; outside it was rewritten as two others.
    const result = merged(
      "intro\n\none two\n\nend\n",
      "intro\n\nthree\n\nfour\n\nend\n",
      edit(null, 1, 2, paragraph("one", "b1"), paragraph("two")),
    );
    expect(result.text).toContain("three\n\nfour");
    expect(result.text).toContain("one\n\ntwo");
    expect(result.text.startsWith("intro\n\n")).toBe(true);
    expect(result.text.endsWith("end\n")).toBe(true);
  });

  test("both kept: the report names every one of my blocks", () => {
    // I split one paragraph in two; outside one of its words changed.
    const result = merged(
      "intro\n\none two\n\nend\n",
      "intro\n\none 2\n\nend\n",
      edit(null, 1, 2, paragraph("one", "b1"), paragraph("two")),
    );
    expect(result.text).toBe("intro\n\none 2\n\none\n\ntwo\n\nend\n");
    expect(result.report.keptBoth).toEqual([{ theirs: ["b1"], mine: ["b2", "b3"] }]);
  });

  test("a pair over the lining up's limit loses nothing and reports the places", () => {
    const result = mergePageEdits("a\n\nb\n\nc\n", "z\n\nb\n\ny\n", [retype(2, "C")], {
      ...options,
      maxChanges: 0,
    });
    if (!result.ok) throw new Error("refused");
    expect(result.text).toContain("z");
    expect(result.text).toContain("y");
    expect(result.text).toContain("C");
    expect(result.report.kept.length + result.report.keptBoth.length).toBe(1);
  });
});

describe("mergePageEdits: lists and structure", () => {
  test("items reordered elsewhere around the item I changed: one list, merged", () => {
    expect(
      merged("- a\n- b\n- c\n", "- c\n- a\n- b\n", edit("b0", 1, 2, item("B", "b0.1"))).text,
    ).toBe("- c\n- a\n- B\n");
  });

  test("the item I changed was moved elsewhere: both lists stay, as two lists", () => {
    const result = merged(
      "- a\n- b\n\nend\n",
      "- a\n  - b\n\nend\n",
      edit("b0", 1, 2, item("B", "b0.1")),
    );
    // Theirs as it is, mine after it with another marker, so they don't join.
    expect(result.text).toBe("- a\n  - b\n\n* a\n* B\n\nend\n");
    expect(result.report.keptBoth).toEqual([{ theirs: ["b0"], mine: ["b1"] }]);
  });

  test("an indent in a place nobody else changed applies, with a change elsewhere", () => {
    expect(
      merged(
        "- a\n- b\n\nend\n",
        "- a\n- b\n\nEND\n",
        edit(
          "b0",
          0,
          2,
          item("a", "b0.0", [
            {
              kind: "new",
              data: { type: "list", ordered: false, start: null },
              continues: null,
              children: [keep("b0.1")],
            },
          ]),
        ),
      ).text,
    ).toBe("- a\n  - b\n\nEND\n");
  });

  test("an item I changed in a list that got another item elsewhere", () => {
    expect(
      merged("1. a\n2. b\n", "1. new\n2. a\n3. b\n", edit("b0", 1, 2, item("B", "b0.1"))).text,
    ).toBe("1. new\n2. a\n3. B\n");
  });

  test("a task ticked elsewhere while I edited its text: one ticked task with my text", () => {
    expect(
      merged(
        "- [ ] buy milk\n",
        "- [x] buy milk\n",
        edit("b0", 0, 1, item("buy oat milk", "b0.0", [], false)),
      ).text,
    ).toBe("- [x] buy oat milk\n");
  });

  test("my item whose item was deleted elsewhere stays in its list, where it was", () => {
    const result = merged("- a\n- b\n- c\n", "- a\n- c\n", edit("b0", 1, 2, item("B", "b0.1")));
    expect(result.text).toBe("- a\n- B\n- c\n");
    expect(result.report.kept).toEqual(["b0.1"]);
  });
});

describe("KeepBoth", () => {
  test("edits it can't write throw, so the merge refuses them rather than dropping them", () => {
    const start = "a\n\nb\n";
    const current = "top\n\na\n\nb\n";
    const places = new MergePlaces(
      readDocument(start, mdastParser),
      readDocument(current, mdastParser),
      lineUpPage(start, current),
    );
    const keeper = new KeepBoth(places, start, options);
    const group = { edits: [{ index: 0, edit: edit(null, 5, 6) }], top: null };
    expect(() => keeper.keepBoth(group)).toThrow(KeepBothError);
  });

  test("edits that delete the whole place throw too, so the delete isn't dropped unnoticed", () => {
    const start = "a\n\nb\n";
    const current = "top\n\na\n\nb\n";
    const places = new MergePlaces(
      readDocument(start, mdastParser),
      readDocument(current, mdastParser),
      lineUpPage(start, current),
    );
    const keeper = new KeepBoth(places, start, options);
    const group = { edits: [{ index: 0, edit: edit(null, 1, 2) }], top: null };
    expect(() => keeper.keepBoth(group)).toThrow(KeepBothError);
  });
});

// Markdown reads adjacent lists with the same marker as one list. Counting them separately
// shifted the conflict markers into the next list, where a choice could delete an unrelated item.
describe("mergePageEdits: the report names the blocks the file holds", () => {
  const start =
    "Intro.\n\n- A stays.\n- B stays.\n- C stays.\n\n1. X0.\n2. X1.\n3. X2.\n4. X3.\n5. X4.\n6. X5.\n";
  // Both replacements share only “A” with the original, so either could be the edit.
  // The merge puts my version in a separate list just above them. Markdown joins the lists.
  const current = start.replace("- A stays.", "- A new1.\n- A out1.").replace("C stays", "C out2");
  // Only “A out1.” shares a word with the original, so my version follows it in the same list.
  const besideAdded = start.replace("- A stays.", "- New.\n- A out1.").replace("C stays", "C out2");
  const item = (value: string, continues: string): EditBlock => ({
    kind: "new",
    data: { type: "list-item", checked: null, inline: [{ type: "text", value }] },
    continues,
    children: [],
  });

  test("an item that would join the list beside it goes into that list", () => {
    const result = merged(
      start,
      current,
      { parent: "b1", from: 0, to: 1, blocks: [item("A mine1.", "b1.0")] },
      { parent: "b1", from: 2, to: 3, blocks: [item("C mine2.", "b1.2")] },
    );
    if (!result.ok) throw new Error("refused");
    const document = readDocument(result.text, mdastParser);
    const textOf = (key: string) => {
      const block = document.byKey.get(key);
      return block ? result.text.slice(block.contentRange.start, block.contentRange.end) : null;
    };
    expect(result.text).toBe(
      current
        .replace("- A new1.", "- A mine1.\n- A new1.")
        .replace("- C out2.", "- C out2.\n- C mine2."),
    );
    expect(
      result.report.keptBoth.map(({ theirs, mine }) => [theirs.map(textOf), mine.map(textOf)]),
    ).toEqual([[["C out2."], ["C mine2."]]]);
    expect(result.report.kept.map(textOf)).toEqual(["A mine1."]);
  });

  test("the same inside a quote", () => {
    const quoted = "> Intro.\n>\n> - A stays.\n> - B stays.\n> - C stays.\n>\n> 1. X0.\n> 2. X1.\n";
    const outside = quoted
      .replace("> - A stays.", "> - A new1.\n> - A out1.")
      .replace("C stays", "C out2");
    const result = merged(
      quoted,
      outside,
      { parent: "b0.1", from: 0, to: 1, blocks: [item("A mine1.", "b0.1.0")] },
      { parent: "b0.1", from: 2, to: 3, blocks: [item("C mine2.", "b0.1.2")] },
    );
    const document = readDocument(result.text, mdastParser);
    const textOf = (key: string) => {
      const block = document.byKey.get(key);
      return block ? result.text.slice(block.contentRange.start, block.contentRange.end) : null;
    };
    expect(
      result.report.keptBoth.map(({ theirs, mine }) => [theirs.map(textOf), mine.map(textOf)]),
    ).toEqual([[["C out2."], ["C mine2."]]]);
  });

  // Account for the joined list when assigning keys. Moving the item in the text instead would
  // put it above the paragraph that belongs before the list.
  test("an item kept beside a paragraph of mine before the list: the text as written before", () => {
    const result = merged(
      start,
      current,
      { parent: null, from: 1, to: 1, blocks: [paragraph("Put in by me.")] },
      { parent: "b1", from: 0, to: 1, blocks: [item("A mine1.", "b1.0")] },
      { parent: "b1", from: 2, to: 3, blocks: [item("C mine2.", "b1.2")] },
    );
    if (!result.ok) throw new Error("refused");
    const document = readDocument(result.text, mdastParser);
    const textOf = (key: string) => {
      const block = document.byKey.get(key);
      return block ? result.text.slice(block.contentRange.start, block.contentRange.end) : null;
    };
    expect(result.text).toBe(
      current
        .replace("- A new1.", "Put in by me.\n\n- A mine1.\n- A new1.")
        .replace("- C out2.", "- C out2.\n- C mine2."),
    );
    expect(document.blocks.map((block) => block.data.type)).toEqual([
      "paragraph",
      "paragraph",
      "list",
      "list",
    ]);
    expect(
      result.report.keptBoth.map(({ theirs, mine }) => [theirs.map(textOf), mine.map(textOf)]),
    ).toEqual([[["C out2."], ["C mine2."]]]);
    expect(result.report.kept.map(textOf)).toEqual(["A mine1."]);
  });

  // Adding a paragraph before the list changes its block key. The report should still
  // point to both versions of A and both versions of C.
  test("an item whose other version is clear beside an added one: both pairs named", () => {
    const edits = [
      { parent: "b1", from: 0, to: 1, blocks: [item("A mine1.", "b1.0")] },
      { parent: "b1", from: 2, to: 3, blocks: [item("C mine2.", "b1.2")] },
    ];
    const written = besideAdded
      .replace("- A out1.", "- A out1.\n- A mine1.")
      .replace("- C out2.", "- C out2.\n- C mine2.");
    const before = { parent: null, from: 1, to: 1, blocks: [paragraph("Put in by me.")] };
    for (const [result, text] of [
      [merged(start, besideAdded, ...edits), written],
      [
        merged(start, besideAdded, before, ...edits),
        written.replace("- New.", "Put in by me.\n\n- New."),
      ],
    ] as const) {
      const document = readDocument(result.text, mdastParser);
      const textOf = (key: string) => {
        const block = document.byKey.get(key);
        return block ? result.text.slice(block.contentRange.start, block.contentRange.end) : null;
      };
      expect(result.text).toBe(text);
      expect(
        result.report.keptBoth.map(({ theirs, mine }) => [theirs.map(textOf), mine.map(textOf)]),
      ).toEqual([
        [["A out1."], ["A mine1."]],
        [["C out2."], ["C mine2."]],
      ]);
      expect(result.report.kept).toEqual([]);
      expect(result.report.keptBothUnmarked).toBeUndefined();
    }
  });

  // When item 9 becomes item 10, its second line gains a space to align with the wider number.
  // The words still match.
  test("a pair whose item moves from 9. to 10. and holds a second line is still answered", () => {
    const start =
      Array.from({ length: 9 }, (_, at) => `${at + 1}. I${at}`).join("\n") + "\n   second line\n";
    const result = merged(
      start,
      start.replace("I0", "I0 out").replace("I8", "I8 out"),
      { parent: "b0", from: 0, to: 1, blocks: [item("I0 mine", "b0.0")] },
      { parent: "b0", from: 8, to: 9, blocks: [item("I8 mine", "b0.8")] },
    );
    if (!result.ok) throw new Error("refused");
    expect(result.report.keptBoth).toEqual([
      { theirs: ["b0.0"], mine: ["b0.1"] },
      { theirs: ["b0.9"], mine: ["b0.10"] },
    ]);
    expect(result.report.keptBothUnmarked).toBeUndefined();
  });

  // The neighboring lists already use both numbered list markers. Markdown joins my list to the
  // first one, so count the pair without pointing at the unrelated list below.
  test("a pair the written text can't hold apart is counted, not named or left out", () => {
    const start = "1. A one.\n2. B two.\n\n1) C three.\n";
    const result = merged(start, start.replace("A one", "A out"), {
      parent: "b0",
      from: 0,
      to: 2,
      blocks: [
        item("B two mine.", "b0.1"),
        {
          kind: "new",
          data: { type: "list-item", checked: null, inline: [{ type: "text", value: "New." }] },
          continues: null,
          children: [],
        },
      ],
    });
    if (!result.ok) throw new Error("refused");
    expect(result.text).toBe("1. A out.\n2. B two.\n\n1. B two mine.\n2. New.\n\n1) C three.\n");
    expect(result.report.keptBoth).toEqual([]);
    expect(result.report.keptBothUnmarked).toBe(1);
  });
});

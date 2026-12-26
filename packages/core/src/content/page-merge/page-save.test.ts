import { describe, expect, test } from "bun:test";
import type { PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { textRevision } from "../page-edit/text-revision.js";
import { savePageText, textChange, type PageSaveRequest } from "./page-save.js";

const options = { parser: mdastParser };

/** My text for top-level block `index`. */
const retype = (index: number, value: string): PageEdit => ({
  parent: null,
  from: index,
  to: index + 1,
  blocks: [
    {
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value }] },
      continues: `b${index}`,
      children: [],
    },
  ],
});

const START = "a\n\nb\n";

function request(overrides: Partial<PageSaveRequest> = {}): PageSaveRequest {
  return {
    revision: textRevision(START, false),
    edits: [retype(1, "B")],
    ...overrides,
  };
}

describe("savePageText", () => {
  test("a file still at the start revision takes the edits directly", () => {
    expect(savePageText({ text: START, bom: false }, request(), options)).toMatchObject({
      status: "saved",
      text: "a\n\nB\n",
      change: { from: 3, to: 4, text: "B" },
      report: { fromOutside: false },
    });
  });

  test("a file changed since then, with no start text in the request: send the start text", () => {
    const file = { text: "top\n\na\n\nb\n", bom: false };
    expect(savePageText(file, request(), options)).toEqual({ status: "send-start-text" });
  });

  test("with the start text, it merges", () => {
    const file = { text: "top\n\na\n\nb\n", bom: false };
    expect(savePageText(file, request({ startText: START }), options)).toMatchObject({
      status: "saved",
      text: "top\n\na\n\nB\n",
      // From the start text the browser has, not the file's text now.
      change: { from: 0, to: 4, text: "top\n\na\n\nB" },
      report: { fromOutside: true },
    });
  });

  test("a start text that doesn't match its revision is refused", () => {
    const file = { text: "top\n\na\n\nb\n", bom: false };
    expect(savePageText(file, request({ startText: "a\n\nc\n" }), options)).toEqual({
      status: "start-text-mismatch",
    });
    // The BOM counts: the same text with a BOM is another revision.
    expect(savePageText(file, request({ startText: START, startBom: true }), options)).toEqual({
      status: "start-text-mismatch",
    });
  });

  test("an edit that doesn't fit the start text is refused", () => {
    const outcome = savePageText(
      { text: START, bom: false },
      request({ edits: [{ parent: null, from: 0, to: 9, blocks: [] }] }),
      options,
    );
    expect(outcome.status).toBe("refused");
  });
});

// A merge returns the editor’s version separately so queued edits keep their block positions.
describe("savePageText returns the editor’s version after a merge", () => {
  const ABC = "a\n\nb\n\nc\n";
  const fromAbc = (overrides: Partial<PageSaveRequest> = {}): PageSaveRequest => ({
    revision: textRevision(ABC, false),
    startText: ABC,
    edits: [retype(1, "B")],
    ...overrides,
  });

  test("omits own when the file hasn’t changed outside the editor", () => {
    const outcome = savePageText({ text: ABC, bom: false }, fromAbc(), options);
    expect(outcome.status === "saved" && outcome.own).toBeUndefined();
  });

  test("returns the local text, its revision and the change from the starting text", () => {
    const outcome = savePageText({ text: "top\n\n" + ABC, bom: false }, fromAbc(), options);
    expect(outcome).toMatchObject({
      status: "saved",
      text: "top\n\na\n\nB\n\nc\n",
      own: {
        revision: textRevision("a\n\nB\n\nc\n", false),
        change: textChange(ABC, "a\n\nB\n\nc\n"),
        text: "a\n\nB\n\nc\n",
        bom: false,
        retake: [],
      },
    });
  });

  test("uses the original byte order mark for the local revision", () => {
    const outcome = savePageText(
      { text: "top\n\n" + ABC, bom: false },
      fromAbc({ revision: textRevision(ABC, true), startBom: true }),
      options,
    );
    expect(outcome).toMatchObject({
      own: { revision: textRevision("a\n\nB\n\nc\n", true), bom: true },
    });
  });

  test("identifies replacement blocks by their positions in the local text", () => {
    const html: PageEdit = {
      parent: null,
      from: 1,
      to: 2,
      blocks: [
        {
          kind: "new",
          data: {
            type: "paragraph",
            inline: [
              { type: "html", source: "<div>" },
              { type: "text", value: " x" },
            ],
          },
          continues: "b1",
          children: [],
        },
      ],
    };
    // Two blocks inserted outside the editor move this range down two positions on disk.
    const outcome = savePageText(
      { text: "top\n\nmore\n\n" + ABC, bom: false },
      fromAbc({ edits: [html] }),
      options,
    );
    expect(outcome).toMatchObject({ own: { retake: [{ parent: null, from: 1, to: 2, sent: 1 }] } });
  });

  // The next edit uses the block positions in the editor when the first save began.
  describe("edits typed while a save is pending", () => {
    const merged = "top\n\na\n\nB\n\nc\n";
    const first = savePageText({ text: "top\n\n" + ABC, bom: false }, fromAbc(), options);
    if (first.status !== "saved" || first.own === undefined) throw new Error("no merge");
    const own = first.own;

    test("reproduces the misplaced edit when starting from the merged file", () => {
      const outcome = savePageText(
        { text: merged, bom: false },
        { revision: textRevision(merged, false), edits: [retype(2, "C")] },
        options,
      );
      expect(outcome).toMatchObject({ text: "top\n\na\n\nC\n\nc\n" });
    });

    test("edits the intended block when starting from the editor’s version", () => {
      const outcome = savePageText(
        { text: merged, bom: false },
        { revision: own.revision, startText: own.text, edits: [retype(2, "C")] },
        options,
      );
      expect(outcome).toMatchObject({
        text: "top\n\na\n\nB\n\nC\n",
        own: { text: "a\n\nB\n\nC\n" },
      });
    });

    test("uses the second save’s local text for the third save", () => {
      const second = savePageText(
        { text: merged, bom: false },
        { revision: own.revision, startText: own.text, edits: [retype(2, "C")] },
        options,
      );
      if (second.status !== "saved" || second.own === undefined) throw new Error("no merge");
      const outcome = savePageText(
        { text: second.text, bom: false },
        { revision: second.own.revision, startText: second.own.text, edits: [retype(0, "A")] },
        options,
      );
      expect(outcome).toMatchObject({ text: "top\n\nA\n\nB\n\nC\n" });
    });
  });
});

// Until the editor reads the merged file, each save starts from the previous local edit.
describe("consecutive saves before the editor reads the merged file", () => {
  /** Saves `edits` made on `start` to `file`, as the editor does: from its revision, with its text. */
  function saveFrom(file: string, start: string, edits: PageEdit[]) {
    const outcome = savePageText(
      { text: file, bom: false },
      { revision: textRevision(start, false), startText: start, edits },
      options,
    );
    if (outcome.status !== "saved") throw new Error(outcome.status);
    return outcome;
  }
  const ownOf = (outcome: ReturnType<typeof saveFrom>) => {
    if (outcome.own === undefined) throw new Error("no own edits");
    return outcome.own.text;
  };

  test.each([
    ["a block came in above", "top\n\na\n\nb\n\nc\n", "top\n\na\n\nB\n\nC\n"],
    ["the block above was removed", "b\n\nc\n", "B\n\nC\n"],
  ])("paragraphs, %s", (_case, outside, written) => {
    const first = saveFrom(outside, "a\n\nb\n\nc\n", [retype(1, "B")]);
    const second = saveFrom(first.text, ownOf(first), [retype(2, "C")]);
    expect(second.text).toBe(written);
  });

  test("updates the local copy of a conflicting block without adding a third copy", () => {
    const first = saveFrom("a\n\nb two\n\nc\n", "a\n\nb\n\nc\n", [retype(1, "b one")]);
    expect(first.text).toBe("a\n\nb two\n\nb one\n\nc\n");
    const second = saveFrom(first.text, ownOf(first), [retype(1, "b one more")]);
    expect(second.text).toBe("a\n\nb two\n\nb one more\n\nc\n");
  });

  const table = (...rows: [string, string][]) =>
    ["| Item | Cost |", "| - | -: |", ...rows.map(([item, cost]) => `| ${item} | ${cost} |`)].join(
      "\n",
    );
  /** The table at top-level `index`, with the cost of data row `row` (from 0) made `cost`. */
  const costIn = (index: number, rows: number, row: number, cost: string): PageEdit => ({
    parent: null,
    from: index,
    to: index + 1,
    blocks: [
      {
        kind: "new",
        data: {
          type: "table",
          align: [
            { kind: "keep", column: 0 },
            { kind: "keep", column: 1 },
          ],
          rows: Array.from({ length: rows + 1 }, (_row, at) => [
            { kind: "keep", row: at, column: 0 },
            at === row + 1
              ? { kind: "new", inline: [{ type: "text", value: cost }] }
              : { kind: "keep", row: at, column: 1 },
          ]),
        },
        continues: `b${index}`,
        children: [],
      },
    ],
  });
  const rowsOf = (text: string) =>
    [...text.matchAll(/^\| (\w+)\s*\| +(\d+) \|$/gm)].map(([, item, cost]) => `${item} ${cost}`);

  test.each([
    ["a block came in above", (text: string) => "top\n\n" + text],
    ["a block above was removed", (text: string) => text.replace("x\n\n", "")],
  ])("keeps both versions of each table row in place when %s", (_case, around) => {
    const index = 2;
    const start = `x\n\ny\n\n${table(["Dinner", "60"], ["Lunch", "15"], ["Tram", "24"])}\n`;
    const outside = around(
      `x\n\ny\n\n${table(["Dinner", "70"], ["Lunch", "15"], ["Tram", "30"])}\n`,
    );
    const first = saveFrom(outside, start, [costIn(index, 3, 0, "45")]);
    const second = saveFrom(first.text, ownOf(first), [costIn(index, 3, 2, "20")]);
    expect(rowsOf(second.text)).toEqual([
      "Dinner 70",
      "Dinner 45",
      "Lunch 15",
      "Tram 30",
      "Tram 20",
    ]);
    // The third edit changes only the local Dinner row kept by the first save.
    const third = saveFrom(second.text, ownOf(second), [costIn(index, 3, 0, "44")]);
    expect(rowsOf(third.text)).toEqual([
      "Dinner 70",
      "Dinner 44",
      "Lunch 15",
      "Tram 30",
      "Tram 20",
    ]);
  });
});

describe("textChange", () => {
  const apply = (before: string, change: { from: number; to: number; text: string }) =>
    before.slice(0, change.from) + change.text + before.slice(change.to);

  test("is the stretch between the common start and end", () => {
    expect(textChange("one two three", "one 2 three")).toEqual({ from: 4, to: 7, text: "2" });
    expect(textChange("ab", "ab")).toEqual({ from: 2, to: 2, text: "" });
    expect(textChange("", "new")).toEqual({ from: 0, to: 0, text: "new" });
    expect(textChange("gone", "")).toEqual({ from: 0, to: 4, text: "" });
  });

  test("a repeated letter at the edge isn't counted twice", () => {
    const change = textChange("aaa", "aa");
    expect(change.to - change.from).toBe(1);
    expect(apply("aaa", change)).toBe("aa");
  });

  test("applied to the text before, it gives the text after", () => {
    const pairs = [
      ["a\n\nb\n", "top\n\na\n\nB\n"],
      ["x🐦y", "x🐣y"],
      ["same", "same"],
      ["abcabc", "abc"],
    ] as const;
    for (const [before, after] of pairs)
      expect(apply(before, textChange(before, after))).toBe(after);
  });
});

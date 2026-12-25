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

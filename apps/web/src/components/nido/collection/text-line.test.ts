import type { BlockData, PageBlock, PageInline } from "@nido/core/content-contract";
import { describe, expect, it } from "vitest";
import { textLine } from "./text-line";

const range = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range });
const block = (data: BlockData, children: PageBlock[] = []): PageBlock => ({
  key: "b1",
  id: null,
  range,
  byteRange: range,
  contentRange: range,
  data,
  children,
});
const paragraph = (...inline: PageInline[]) => block({ type: "paragraph", inline });

describe("textLine", () => {
  it("joins the blocks' words on one line, without their formatting", () => {
    expect(
      textLine([
        paragraph(text("Due dates are the "), { type: "strong", children: [text("last")], range }),
        block({ type: "list", ordered: false, start: null, marker: "-" }, [
          block({ type: "list-item", checked: null, inline: [text("One\nline")] }),
        ]),
      ]),
    ).toBe("Due dates are the last One line");
  });

  it("is empty for a page with no words", () => {
    expect(textLine([])).toBe("");
    expect(textLine([block({ type: "thematic-break" })])).toBe("");
  });

  it("stops once it's longer than a line", () => {
    const long = Array.from({ length: 50 }, () => paragraph(text("x".repeat(100))));
    expect(textLine(long).length).toBeLessThan(600);
  });
});

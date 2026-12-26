import { describe, expect, test } from "bun:test";
import type { EditBlock, PageEdit } from "./content-contract.js";
import { pageBody, textWithEdits } from "./page-text.js";

const paragraph = (value: string, continues: string | null = null): EditBlock => ({
  kind: "new",
  data: { type: "paragraph", inline: [{ type: "text", value }] },
  continues,
  children: [],
});

const edit = (from: number, to: number, ...blocks: EditBlock[]): PageEdit => ({
  parent: null,
  from,
  to,
  blocks,
});

describe("textWithEdits", () => {
  test("writes the edits into the text as a save would, the rest as it was", () => {
    const text = "---\ntitle: Trip\n---\n# Trip\n\n* one\n* two\n\nold words\n";
    expect(textWithEdits(text, [edit(2, 3, paragraph("new words", "b2"))])).toBe(
      "---\ntitle: Trip\n---\n# Trip\n\n* one\n* two\n\nnew words\n",
    );
  });

  test("is null when an edit can't be written", () => {
    expect(textWithEdits("one\n", [{ ...edit(0, 1), parent: "nowhere" }])).toBeNull();
  });
});

describe("pageBody", () => {
  test("leaves out the properties and the blank lines after them", () => {
    expect(pageBody("---\ntitle: Trip\n---\n\n# Trip\n\nPack light.\n")).toBe(
      "# Trip\n\nPack light.\n",
    );
  });

  test("is the whole text when there are no properties", () => {
    expect(pageBody("# Trip\n\n---\n\nPack light.\n")).toBe("# Trip\n\n---\n\nPack light.\n");
  });
});

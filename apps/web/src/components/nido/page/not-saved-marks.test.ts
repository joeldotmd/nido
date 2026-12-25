import { EditorState } from "@tiptap/pm/state";
import { getSchema } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  clearNotSaved,
  markNotSaved,
  notSavedBlocks,
  notSavedCount,
  notSavedMarks,
  notSavedMarksKey,
} from "./not-saved-marks";
import { pageExtensions } from "./page-schema";

const schema = getSchema(pageExtensions());
const paragraph = (words: string) => schema.nodes.paragraph!.create(null, schema.text(words));
/** `nodes` refused as edited elsewhere. */
const conflict = (...nodes: ProseMirrorNode[]) => [{ nodes, reason: "malformed" as const }];

function state() {
  const doc = schema.nodes.doc!.create(null, [
    paragraph("one"),
    paragraph("two"),
    paragraph("three"),
  ]);
  return EditorState.create({ doc, plugins: [notSavedMarks()] });
}

/** Where each mark sits, as the words of the block it covers. */
function marked(current: EditorState): string[] {
  return (notSavedMarksKey.getState(current)?.find() ?? []).map((mark) =>
    current.doc.textBetween(mark.from, mark.to),
  );
}

describe("Not saved marks", () => {
  it("keeps why Core refused each block", () => {
    let current = state();
    const [one, , three] = [current.doc.child(0), current.doc.child(1), current.doc.child(2)];
    current = current.apply(
      markNotSaved(current, [
        { nodes: [one], reason: "malformed" },
        { nodes: [three], reason: "changes-other-text" },
      ]),
    );
    expect(notSavedBlocks(current)).toEqual([
      { position: 0, reason: "malformed" },
      { position: one.nodeSize + current.doc.child(1).nodeSize, reason: "changes-other-text" },
    ]);
  });

  it("lists marked blocks in the Page's order, a list item before a paragraph below it", () => {
    const item = schema.nodes.listItem!.create(null, paragraph("item"));
    const below = paragraph("below");
    const doc = schema.nodes.doc!.create(null, [
      schema.nodes.bulletList!.create(null, item),
      below,
    ]);
    let current = EditorState.create({ doc, plugins: [notSavedMarks()] });
    current = current.apply(
      markNotSaved(current, [
        { nodes: [below], reason: "changes-other-text" },
        { nodes: [item], reason: "malformed" },
      ]),
    );
    // The tags' tab order follows this: the item's tag, then the paragraph's.
    expect(notSavedBlocks(current)).toEqual([
      { position: 1, reason: "malformed" },
      { position: doc.child(0).nodeSize, reason: "changes-other-text" },
    ]);
  });

  it("marks the blocks given, with the tag's words, and follows them as the Page changes", () => {
    let current = state();
    current = current.apply(markNotSaved(current, conflict(current.doc.child(1))));
    expect(marked(current)).toEqual(["two"]);

    // Typing in front of it, and inside it, keeps the mark on its block.
    current = current.apply(current.tr.insertText("zero ", 1));
    current = current.apply(current.tr.insertText("!", current.doc.child(0).nodeSize + 4));
    expect(marked(current)).toEqual(["two!"]);
  });

  it("replaces marks with the next set, and clears them all", () => {
    let current = state();
    current = current.apply(
      markNotSaved(current, conflict(current.doc.child(0), current.doc.child(2))),
    );
    expect(notSavedCount(current)).toBe(2);
    current = current.apply(markNotSaved(current, conflict(current.doc.child(1))));
    expect(marked(current)).toEqual(["two"]);
    current = current.apply(clearNotSaved(current));
    expect(notSavedCount(current)).toBe(0);
  });

  it("marks nothing for a block the document no longer holds", () => {
    let current = state();
    const gone = current.doc.child(1);
    current = current.apply(current.tr.insertText("x", 6));
    current = current.apply(markNotSaved(current, conflict(gone)));
    expect(notSavedCount(current)).toBe(0);
  });
});

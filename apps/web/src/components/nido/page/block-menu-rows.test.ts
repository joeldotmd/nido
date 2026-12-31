import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { blockRows, blockTypes } from "./block-menu-rows";
import { keptPairs, markPairs } from "./kept-pairs";
import { markNotSaved, notSavedMarks } from "./not-saved-marks";
import { pageExtensions } from "./page-schema";

const p = (words: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text: words }],
});

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

/** Three paragraphs with selections covering the first paragraph and the first two paragraphs. */
function open() {
  editor = new Editor({
    extensions: pageExtensions(),
    content: { type: "doc", content: [p("one"), p("two"), p("three")] },
  });
  editor.registerPlugin(notSavedMarks());
  editor.registerPlugin(keptPairs());
  return { shown: editor, one: { from: 0, to: 5 }, two: { from: 0, to: 10 } };
}

const moveTo = (shown: Editor, blocks: { from: number; to: number }) =>
  blockRows(shown.state, blocks, { canMoveTo: true })
    .flat()
    .find(({ action }) => action.label === "Move to…")?.offered;

describe("the Move to… row", () => {
  it("shows Move to… after Move down only when the editor can open the dialog", () => {
    const { shown, one } = open();
    const labels = (canMoveTo: boolean) =>
      blockRows(shown.state, one, { canMoveTo }).map((group) =>
        group.map(({ action }) => action.label),
      );
    expect(labels(true)[0]).toEqual(["Move up", "Move down", "Move to…"]);
    expect(labels(false)[0]).toEqual(["Move up", "Move down"]);
  });

  it("enables Move to… for one block and disables it for multiple blocks", () => {
    const { shown, one, two } = open();
    expect(moveTo(shown, one)).toBe(true);
    expect(moveTo(shown, two)).toBe(false);
  });

  it("disables Move to… for a block marked Not saved", () => {
    const { shown, one } = open();
    const nodes = [shown.state.doc.child(0)];
    shown.view.dispatch(markNotSaved(shown.state, [{ nodes, reason: "changes-other-text" }]));
    expect(moveTo(shown, one)).toBe(false);
    expect(moveTo(shown, { from: 5, to: 10 })).toBe(true);
  });

  it("disables Move to… for an unresolved edit conflict", () => {
    const { shown, one } = open();
    const transaction = shown.state.tr;
    markPairs(transaction, [{ theirs: [0], mine: [5] }]);
    shown.view.dispatch(transaction);
    expect(moveTo(shown, one)).toBe(false);
    expect(moveTo(shown, { from: 10, to: 17 })).toBe(true);
  });
});

it("keeps Quote under Turn into for callouts and leaves Divider out of that menu", () => {
  editor = new Editor({
    extensions: pageExtensions(),
    content: {
      type: "doc",
      content: [
        {
          type: "callout",
          content: [{ type: "calloutTitle", content: [{ type: "text", text: "Tip" }] }, p("one")],
        },
      ],
    },
  });
  const { state } = editor;
  const callout = { from: 0, to: state.doc.content.size };
  const types = blockTypes(state, callout);
  expect(types?.current).toMatchObject({ id: "callout", icon: "nido.block.callout" });
  const ids = types?.groups.flat().map(({ id }) => id);
  expect(ids).toEqual(expect.arrayContaining(["text", "quote", "codeBlock", "callout"]));
  expect(ids).not.toContain("divider");
  const labels = blockRows(state, callout).map((group) => group.map(({ action }) => action.label));
  expect(labels).toEqual([["Move up", "Move down"], ["Copy", "Duplicate"], ["Delete"]]);
});

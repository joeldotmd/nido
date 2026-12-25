import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { CursorBlock } from "./cursor-block";
import { pageExtensions } from "./page-schema";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** A paragraph, a quote and a list, and the top-level blocks that carry the class. */
function editing() {
  editor = new Editor({
    extensions: [...pageExtensions(), CursorBlock],
    content: "<p>first</p><blockquote><p>quoted</p></blockquote><ul><li><p>item</p></li></ul>",
  });
  const { view } = editor;
  const marked = () =>
    [...view.dom.children].map((block) => block.classList.contains("nido-cursor-block"));
  /** Puts the cursor just after `needle`. */
  const after = (needle: string) => {
    let at = 0;
    view.state.doc.descendants((node, position) => {
      const index = node.isText ? (node.text ?? "").indexOf(needle) : -1;
      if (index >= 0) at = position + index + needle.length;
      return true;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
  };
  return { view, marked, after };
}

describe("the block with the cursor", () => {
  it("is the top-level block the cursor is in, also deep inside it, and follows the cursor", () => {
    const page = editing();
    page.after("first");
    expect(page.marked()).toEqual([true, false, false]);
    page.after("quoted");
    expect(page.marked()).toEqual([false, true, false]);
    page.after("item");
    expect(page.marked()).toEqual([false, false, true]);
  });

  it("is a block the cursor has just moved into as it's made", () => {
    const page = editing();
    page.after("first");
    const { view } = page;
    const end = view.state.selection.from;
    view.dispatch(view.state.tr.split(end));
    view.dispatch(
      view.state.tr.wrap(view.state.doc.resolve(end + 2).blockRange()!, [
        { type: view.state.schema.nodes.blockquote! },
      ]),
    );
    expect(page.marked()).toEqual([false, true, false, false]);
  });

  it("is none for a top-level block selected as a whole", () => {
    const page = editing();
    const { view } = page;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
    expect(page.marked()).toEqual([false, false, false]);
  });
});

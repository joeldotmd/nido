import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { blocksAt } from "./block-actions";
import { PickedBlocks, pickBlocks, pickedBlocks } from "./block-handle";
import { replaceChanged } from "./outside-changes";
import { pageExtensions } from "./page-schema";
import { FROM_CORE, PageTyping } from "./page-typing";

const p = (words: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text: words }],
});
/** A paragraph with only a wiki link or an image, whose Markdown is `source`. */
const only = (type: "nidoWikiLink" | "nidoImage", source: string): JSONContent => ({
  type: "paragraph",
  content: [{ type, attrs: { source } }],
});
const li = (...content: JSONContent[]): JSONContent => ({ type: "listItem", content });
const ul = (...content: JSONContent[]): JSONContent => ({ type: "bulletList", content });
const callout = (...content: JSONContent[]): JSONContent => ({
  type: "callout",
  content: [{ type: "calloutTitle" }, ...content],
});

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** Open the menu for the block containing `words`. */
function picked(words: string, ...content: JSONContent[]) {
  const shown = new Editor({
    element: document.createElement("div"),
    extensions: [...pageExtensions(), PageTyping, PickedBlocks],
    content: { type: "doc", content },
  });
  editor = shown;
  let place = -1;
  shown.state.doc.descendants((node, position) => {
    const source: unknown = node.firstChild?.attrs.source;
    if (node.isTextblock && (node.textContent === words || source === words)) place = position;
  });
  shown.view.dispatch(pickBlocks(shown.state, blocksAt(shown.state, place)));
  const having = (name: string) =>
    [...shown.view.dom.querySelectorAll(`.${name}`)].map((block) => block.textContent);
  return {
    /** The page as it is on disk now. */
    changed(...next: JSONContent[]) {
      const { state, view, schema } = shown;
      const transaction = state.tr.setMeta(FROM_CORE, true);
      replaceChanged(transaction, schema.nodeFromJSON({ type: "doc", content: next }));
      view.dispatch(transaction);
    },
    /** The text of the menu's block. */
    text() {
      const blocks = pickedBlocks(shown.state);
      const source = (leaf: ProseMirrorNode) => String(leaf.attrs.source ?? "");
      return blocks && shown.state.doc.textBetween(blocks.from, blocks.to, "|", source);
    },
    tinted: () => having("nido-picked-block"),
    faded: () => having("nido-dragged-block"),
    drag: () => shown.view.dispatch(pickBlocks(shown.state, pickedBlocks(shown.state), true)),
    close: () => shown.view.dispatch(pickBlocks(shown.state, null)),
  };
}

describe("the block whose menu is open", () => {
  it("is tinted until the menu closes", () => {
    const page = picked("two", p("one"), p("two"));
    expect(page.tinted()).toEqual(["two"]);
    page.close();
    expect(page.tinted()).toEqual([]);
  });

  it("is faded instead while it's dragged, and followed the same way", () => {
    const page = picked("two", p("one"), p("two"));
    page.drag();
    expect(page.tinted()).toEqual([]);
    page.changed(p("zero"), p("one"), p("two"));
    expect(page.faded()).toEqual(["two"]);
    page.changed(p("zero"), p("one"));
    expect(page.faded()).toEqual([]);
    expect(page.text()).toBeNull();
  });

  it("is followed when blocks come in above it", () => {
    const page = picked("two", p("one"), p("two"));
    page.changed(p("zero"), p("one, changed"), p("two"));
    expect(page.text()).toBe("two");
  });

  it("is followed when it changes itself", () => {
    const page = picked("two", p("one"), p("two"), p("three"));
    page.changed(p("one"), p("two, changed"), p("three"));
    expect(page.text()).toBe("two, changed");
    expect(page.tinted()).toEqual(["two, changed"]);
  });

  it("follows its text past a neighbor, and is let go when both have new text", () => {
    const page = picked("two", p("one"), p("two"), p("three"));
    page.changed(p("two"), p("one"), p("three"));
    expect(page.text()).toBe("two");
    page.changed(p("four"), p("five"), p("three"));
    expect(page.text()).toBeNull();
    editor?.destroy();
    const list = picked("b", ul(li(p("a")), li(p("b"))));
    list.changed(ul(li(p("c")), li(p("d"))));
    expect(list.text()).toBeNull();
  });

  it("tells blocks with only a wiki link or an image apart", () => {
    const link = (source: string) => li(only("nidoWikiLink", source));
    const list = picked("[[Alpha]]", ul(link("[[Alpha]]"), link("[[Beta]]")));
    list.changed(ul(link("[[Alpha 1]]"), link("[[Beta]]")));
    expect(list.text()).toBe("[[Alpha 1]]");
    list.changed(ul(link("[[New]]"), link("[[Alpha 2]]")));
    expect(list.text()).toBeNull();
    editor?.destroy();
    const image = (source: string) => only("nidoImage", source);
    const images = picked("![](b.png)", image("![](a.png)"), image("![](b.png)"));
    images.changed(image("![](a.png)"), image("![](c.png)"));
    expect(images.text()).toBe("![](c.png)");
    images.changed(image("![](d.png)"), image("![](e.png)"));
    expect(images.text()).toBeNull();
  });

  it("is followed when a neighbor of another type changes with it", () => {
    const heading = (words: string): JSONContent => ({ ...p(words), type: "heading" });
    const page = picked("two", heading("one"), p("two"), p("three"));
    page.changed(heading("one, too"), p("two, too"), p("three"));
    expect(page.text()).toBe("two, too");
  });

  it("is followed inside a list and a callout that came in whole", () => {
    const list = picked("b", ul(li(p("a")), li(p("b"))));
    list.changed(ul(li(p("a")), li(p("b, changed"))));
    expect(list.text()).toBe("b, changed");
    editor?.destroy();
    const note = picked("b", callout(p("a"), p("b")));
    note.changed(callout(p("a, changed"), p("b")));
    expect(note.text()).toBe("b");
  });

  it("is let go when it's gone, or can't be told apart", () => {
    const gone = picked("two", p("one"), p("two"), p("three"));
    gone.changed(p("one"), p("three"));
    expect(gone.text()).toBeNull();
    expect(gone.tinted()).toEqual([]);
    editor?.destroy();
    const fewer = picked("two", p("one"), p("two"), p("three"));
    fewer.changed(p("new"), p("three"));
    expect(fewer.text()).toBeNull();
  });
});

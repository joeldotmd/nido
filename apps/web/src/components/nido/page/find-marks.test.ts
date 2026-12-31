import { undoDepth } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearFound, findInPage, FindMarks, foundIn, pickedText, stepMatch } from "./find-marks";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

const t = (text: string, ...marks: string[]): JSONContent => ({
  type: "text",
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });

let editor: Editor | undefined;
afterEach(() => editor?.destroy());

function pageOf(...content: JSONContent[]) {
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping, FindMarks],
    content: { type: "doc", content },
  });
  return editor;
}

/** Read matches from the document so a match split across styles counts once. */
const words = ({ state }: Editor) =>
  foundIn(state).matches.map(({ from, to }) =>
    state.doc.textBetween(from, to, "|", (leaf) => `<${leaf.type.name}>`),
  );
const marked = ({ view }: Editor) =>
  [...view.dom.querySelectorAll(".nido-page-match")].map((mark) => mark.textContent);
const current = ({ view }: Editor) =>
  [...view.dom.querySelectorAll('[data-find-match="current"]')].map((mark) => mark.textContent);

describe("page search", () => {
  it("ignores case, accents, and formatting but stops at block boundaries and images", () => {
    const shown = pageOf(
      p(t("A Café "), t("ta", "bold"), t("ble, cafe")),
      p(t("table")),
      p(t("ca"), { type: "nidoImage", attrs: { alt: "cafe" } }, t("fe")),
      p(t("cafe\ntable")),
    );
    findInPage(shown.view, "cafe table");
    expect(words(shown)).toEqual(["Café table", "cafe\ntable"]);
    expect(marked(shown)).toEqual(["Café ", "ta", "ble", "cafe\ntable"]);
    findInPage(shown.view, "cafe");
    expect(words(shown)).toEqual(["Café", "cafe", "cafe"]);
  });

  it("finds text in tables, callouts, code, and HTML shown as source", () => {
    const cell = (text: string) => ({ type: "tableCell", content: [p(t(text))] });
    const shown = pageOf(
      { type: "table", content: [{ type: "tableRow", content: [cell("tram"), cell("a tram")] }] },
      {
        type: "callout",
        attrs: { kind: "note" },
        content: [{ type: "calloutTitle", content: [t("Tram times")] }, p(t("The tram."))],
      },
      { type: "nidoCode", attrs: { language: "ts" }, content: [t("const tram = 1;")] },
      { type: "opaque", attrs: { label: "HTML" }, content: [t("<details>\ntram\n</details>")] },
    );
    findInPage(shown.view, "tram");
    expect(marked(shown)).toEqual(["tram", "tram", "Tram", "tram", "tram", "tram"]);
    // The callout title is searchable, but its kind label is not.
    findInPage(shown.view, "note");
    expect(foundIn(shown.state).matches).toEqual([]);
  });

  it("highlights a wiki link once even when its label matches twice", () => {
    const wiki = { type: "nidoWikiLink", attrs: { kind: "item", label: "ab ab", href: "/x" } };
    const shown = pageOf(p(t("ab "), wiki, t(" ab")));
    findInPage(shown.view, "ab");
    expect(words(shown)).toEqual(["ab", "<nidoWikiLink>", "ab"]);
    expect(shown.view.dom.querySelector("a.nido-page-match")).toHaveTextContent("ab ab");
  });

  it("wraps at both ends without changing the page, undo history, or cursor position", () => {
    const shown = pageOf(p(t("one two one")), p(t("one")));
    shown.commands.setTextSelection(6);
    const { doc, selection } = shown.state;
    const depth: unknown = undoDepth(shown.state);
    findInPage(shown.view, "one");
    expect(foundIn(shown.state).current).toBe(0);
    stepMatch(shown.view, true);
    expect(foundIn(shown.state).current).toBe(2);
    stepMatch(shown.view, false);
    stepMatch(shown.view, false);
    expect(foundIn(shown.state).current).toBe(1);
    expect(current(shown)).toEqual(["one"]);
    expect(marked(shown)).toHaveLength(3);
    expect(shown.state.doc).toBe(doc);
    expect(shown.state.selection.eq(selection)).toBe(true);
    expect(undoDepth(shown.state)).toBe(depth);
    clearFound(shown.view);
    expect(marked(shown)).toEqual([]);
  });

  it("highlights the last match offscreen when stepping back from the first", () => {
    const shown = pageOf(...Array.from({ length: 100 }, (_, index) => p(t(`one ${index}`))));
    const { dom } = shown.view;
    // Space paragraphs 100px apart so the last match starts outside the viewport.
    const layout = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Element) {
        return new DOMRect(0, [...dom.children].indexOf(this) * 100, 100, 100);
      });
    findInPage(shown.view, "one");
    const last = dom.lastElementChild!;
    expect(marked(shown).length).toBeLessThan(100);
    expect(last.querySelector(".nido-page-match")).toBeNull();
    stepMatch(shown.view, true);
    expect(foundIn(shown.state).current).toBe(99);
    expect(last.querySelector('[data-find-match="current"]')).toHaveTextContent("one");
    layout.mockRestore();
  });

  it("keeps the current match when you insert another one before it", () => {
    const shown = pageOf(p(t("tram and tram")));
    findInPage(shown.view, "tram");
    stepMatch(shown.view, false);
    shown.view.dispatch(shown.state.tr.insertText("My tram, ", 1));
    expect(marked(shown)).toEqual(["tram", "tram"]);
    expect(foundIn(shown.state).current).toBe(1);
    findInPage(shown.view, "tram");
    expect(marked(shown)).toEqual(["tram", "tram", "tram"]);
    expect(foundIn(shown.state).current).toBe(2);
    // Navigation must also work before the next search runs, even if all matches are gone.
    const all = TextSelection.create(shown.state.doc, 1, shown.state.doc.content.size - 1);
    shown.view.dispatch(shown.state.tr.setSelection(all).deleteSelection());
    expect(foundIn(shown.state).matches).toEqual([]);
    stepMatch(shown.view, false);
    findInPage(shown.view, "tram");
    expect(foundIn(shown.state).current).toBe(-1);
  });

  it("advances to the next match when you delete the current one", () => {
    const shown = pageOf(p(t("tram one tram two tram")));
    findInPage(shown.view, "tram");
    stepMatch(shown.view, false);
    shown.view.dispatch(shown.state.tr.delete(10, 14));
    expect(foundIn(shown.state)).toMatchObject({ current: 1, matches: { length: 2 } });
    expect(current(shown)).toEqual(["tram"]);
    // Deleting the last match wraps the search back to the first.
    const { from, to } = foundIn(shown.state).matches[1]!;
    shown.view.dispatch(shown.state.tr.delete(from, to));
    expect(foundIn(shown.state)).toMatchObject({ current: 0, matches: { length: 1 } });
  });

  it("uses wiki link labels and skips selections with a line break or an image", () => {
    const wiki = { type: "nidoWikiLink", attrs: { kind: "item", label: "Lantern", href: "/x" } };
    const shown = pageOf(
      p(t("Take the "), wiki, t(" along.")),
      p(t("a"), { type: "hardBreak" }, t("b")),
      p(t("a"), { type: "nidoImage", attrs: { alt: "cat" } }, t("b")),
    );
    const pick = (index: number) => {
      const { doc, tr } = shown.state;
      let start = 1;
      for (let at = 0; at < index; at++) start += doc.child(at).nodeSize;
      const end = start + doc.child(index).content.size;
      shown.view.dispatch(tr.setSelection(TextSelection.create(doc, start, end)));
      return pickedText(shown.state);
    };
    expect(pick(0)).toBe("Take the Lantern along.");
    findInPage(shown.view, pick(0));
    expect(foundIn(shown.state).matches).toHaveLength(1);
    expect([pick(1), pick(2)]).toEqual(["", ""]);
  });
});

import { TextSelection } from "@tiptap/pm/state";
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";
import { PageKeys } from "./page-keys";
import { PageSearchMenu, pageSearchOf } from "./page-search-menu";
import { PageTyping } from "./page-typing";

const text = (value: string): JSONContent => ({ type: "text", text: value });
const paragraph = (words = ""): JSONContent => ({
  type: "paragraph",
  content: words === "" ? [] : [text(words)],
});

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

/** A Page open for typing, with the cursor at the end of its first block. */
function editing(blocks: JSONContent[]) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: [...pageExtensions(), PageTyping, PageKeys, PageSearchMenu],
    content: { type: "doc", content: blocks },
    enableInputRules: false,
    enablePasteRules: false,
  });
  const shown = editor;
  const end = (shown.state.doc.firstChild?.nodeSize ?? 2) - 1;
  shown.view.dispatch(shown.state.tr.setSelection(TextSelection.create(shown.state.doc, end)));
  return shown;
}

const type = (shown: Editor, letters: string) => shown.commands.insertContent(letters);
const press = (shown: Editor, key: string) =>
  shown.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const tinted = (shown: Editor) =>
  [...shown.view.dom.querySelectorAll(".nido-page-search-typed")].map((node) => node.textContent);
const typed = (shown: Editor) => {
  const state = pageSearchOf(shown).state;
  return state && shown.state.doc.textBetween(state.range.from, state.range.to);
};

describe("the Page search at the cursor", () => {
  it('opens on "[[" and on "@", and what follows, spaces too, is what it searches for', () => {
    const shown = editing([paragraph("See also ")]);
    type(shown, "[[");
    expect(pageSearchOf(shown).state?.query).toBe("");
    type(shown, "packing li");
    expect(pageSearchOf(shown).state?.query).toBe("packing li");
    expect(typed(shown)).toBe("[[packing li");

    const other = editing([paragraph("Ask ")]);
    type(other, "@");
    expect(pageSearchOf(other).state?.query).toBe("");
    type(other, "bud");
    expect(typed(other)).toBe("@bud");
  });

  it('opens at the start of a block too, but not for "@" inside a word, as in an email address', () => {
    const shown = editing([paragraph()]);
    type(shown, "@");
    expect(pageSearchOf(shown).state).not.toBeNull();

    const mail = editing([paragraph("Write to ana")]);
    type(mail, "@example.com");
    expect(pageSearchOf(mail).state).toBeNull();
    expect(mail.state.doc.textContent).toBe("Write to ana@example.com");
  });

  it('opens only as "@" or "[[" is typed, not with the cursor put after one already there', () => {
    for (const line of ["Call mom @phone", "Meet @ 3pm in room 4", "Notes on [[ and ]] in wikis"]) {
      const shown = editing([paragraph(line), paragraph("Next")]);
      expect(pageSearchOf(shown).state).toBeNull();
      // Into the next block and back to the line's end.
      shown.commands.setTextSelection(shown.state.doc.content.size - 1);
      shown.commands.setTextSelection(line.length + 1);
      expect(pageSearchOf(shown).state).toBeNull();
    }
    // Nor right after a trigger with nothing between.
    for (const { line, at } of [
      { line: "Ping @", at: "Ping @".length },
      { line: "Meet @ 3pm", at: "Meet @".length },
      { line: "Notes on [[ and ]]", at: "Notes on [[".length },
    ]) {
      const shown = editing([paragraph(line), paragraph("Next")]);
      shown.commands.setTextSelection(shown.state.doc.content.size - 1);
      shown.commands.setTextSelection(at + 1);
      expect(pageSearchOf(shown).state).toBeNull();
      expect(tinted(shown)).toEqual([]);
    }
    // A pasted "@name" opens nothing either.
    const pasted = editing([paragraph("Ask ")]);
    type(pasted, "@ana");
    expect(pageSearchOf(pasted).state).toBeNull();
  });

  it("opens nothing in code", () => {
    const shown = editing([
      { type: "nidoCode", attrs: { language: null }, content: [text("let a = ")] },
    ]);
    type(shown, "@");
    expect(pageSearchOf(shown).state).toBeNull();
  });

  it("tints what's typed while it's open; Escape closes it and leaves the characters plain", () => {
    const shown = editing([paragraph("See also ")]);
    type(shown, "@");
    type(shown, "pack");
    expect(tinted(shown)).toEqual(["@pack"]);
    press(shown, "Escape");
    expect(pageSearchOf(shown).state).toBeNull();
    expect(tinted(shown)).toEqual([]);
    expect(shown.state.doc.textContent).toBe("See also @pack");
    type(shown, "ing");
    expect(tinted(shown)).toEqual([]);
  });
});

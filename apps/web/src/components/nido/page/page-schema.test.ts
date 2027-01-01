import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageExtensions } from "./page-schema";

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

const image: JSONContent = { type: "nidoImage", attrs: { src: "hall.png", alt: "The hall" } };
const text = (words: string): JSONContent => ({ type: "text", text: words });
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });

/** Open the editor and provide a way to check which paragraphs have the image-only class. */
function editing(...content: JSONContent[]) {
  const shown = new Editor({
    extensions: pageExtensions(),
    content: { type: "doc", content },
  });
  editor = shown;
  const marked = () =>
    [...shown.view.dom.querySelectorAll("p")].map((line) =>
      line.classList.contains("nido-image-only"),
    );
  return { shown, marked };
}

describe("paragraphs containing only images", () => {
  it("marks paragraphs with one or more images, including inside quotes", () => {
    const { marked } = editing(
      paragraph(image),
      paragraph(image, text("\n"), image),
      paragraph(image, { type: "hardBreak" }, image),
      { type: "blockquote", content: [paragraph(image)] },
      paragraph(text("The hall: "), image),
      paragraph(text("The hall")),
      { type: "paragraph" },
    );
    expect(marked()).toEqual([true, true, true, true, false, false, false]);
  });

  it("removes the class when text is added and restores it when the text is deleted", () => {
    const { shown, marked } = editing(paragraph(image));
    shown.view.dispatch(shown.state.tr.insertText("Hall", 2));
    expect(marked()).toEqual([false]);
    shown.view.dispatch(shown.state.tr.delete(2, 6));
    expect(marked()).toEqual([true]);
  });
});

import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { pageEditsSince } from "./page-edits";
import { relink } from "./page-relink";
import { pageExtensions } from "./page-schema";

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

/** A paragraph with a link, a wiki link and an image, each going to `folder`. */
function page(folder: string): JSONContent {
  const link = {
    kind: "item",
    href: `/${folder}/other`,
    route: `/${folder}/other`,
    path: `${folder}/other.md`,
  };
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        attrs: { key: "b0" },
        content: [
          {
            type: "text",
            text: "Other",
            marks: [{ type: "nidoLink", attrs: { ...link, rawHref: "other.md", rawTitle: null } }],
          },
          { type: "text", text: " " },
          { type: "nidoWikiLink", attrs: { ...link, label: "other", source: "[[other]]" } },
          {
            type: "nidoImage",
            attrs: { src: `/raw/${folder}/pic.png`, alt: "Pic", source: "![Pic](pic.png)" },
          },
        ],
      },
      { type: "paragraph", attrs: { key: "b1" }, content: [{ type: "text", text: "Next." }] },
    ],
  };
}

/** `content` with each link written as `rawHref`, still going where it went. */
function writtenAs(content: JSONContent, rawHref: string): JSONContent {
  return {
    ...content,
    marks: content.marks?.map((mark) =>
      mark.type === "nidoLink" ? { ...mark, attrs: { ...mark.attrs, rawHref } } : mark,
    ),
    content: content.content?.map((node) => writtenAs(node, rawHref)),
  };
}

function editing(content: JSONContent) {
  const editor = new Editor({ extensions: pageExtensions(), content });
  editors.push(editor);
  return editor;
}

describe("relink", () => {
  it("takes where each link and image goes in the same Markdown read elsewhere", () => {
    const editor = editing(page("old"));
    const tr = editor.state.tr;
    expect(relink(tr, page("new"))).toBe(true);
    editor.view.dispatch(tr);
    const json = JSON.stringify(editor.getJSON());
    expect(json).not.toContain("old/");
    expect(editor.getJSON()).toEqual(editing(page("new")).getJSON());
  });

  it("changes nothing where they all go there already", () => {
    const editor = editing(page("old"));
    const tr = editor.state.tr;
    expect(relink(tr, page("old"))).toBe(false);
    expect(tr.docChanged).toBe(false);
  });

  it("leaves a link written another way as it is", () => {
    const editor = editing(page("old"));
    const other = writtenAs(page("new"), "else.md");
    const tr = editor.state.tr;
    relink(tr, other);
    const mark = tr.doc.firstChild?.firstChild?.marks[0];
    expect(mark?.attrs.path).toBe("old/other.md");
  });

  it("leaves a block whose links only go elsewhere out of the next save", () => {
    const editor = editing(page("old"));
    const start = editor.state.doc;
    const tr = editor.state.tr;
    relink(tr, page("new"));
    editor.view.dispatch(tr);
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, " More.");
    const edits = pageEditsSince(start, editor.state.doc);
    expect(edits.map(({ from, to }) => ({ from, to }))).toEqual([{ from: 1, to: 2 }]);
  });

  it("still saves a link whose written address changed", () => {
    const editor = editing(page("old"));
    const start = editor.state.doc;
    const moved = writtenAs(page("new"), "new/other.md");
    editor.commands.setContent(moved);
    expect(pageEditsSince(start, editor.state.doc).map(({ from }) => from)).toEqual([0]);
  });
});

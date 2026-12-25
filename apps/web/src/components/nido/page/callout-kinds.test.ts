import type { BlockData, PageBlock, PageDocument, PageInline } from "@nido/core/content-contract";
import { undo } from "@tiptap/pm/history";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { CALLOUT_KINDS, changeCalloutKind, turnIntoQuote } from "./callout-kinds";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { pageEditsSince } from "./page-edits";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

const links: PageLinks = {
  item: ({ path }) => ({ href: `/at/${path}`, route: `/at/${path}` }),
  raw: (path) => `/raw/${path}`,
};

const noRange = { start: 0, end: 0 };
const text = (value: string): PageInline => ({ type: "text", value, range: noRange });
function block(key: string, data: BlockData, children: PageBlock[] = []): PageBlock {
  return {
    key,
    id: null,
    range: noRange,
    byteRange: noRange,
    contentRange: noRange,
    data,
    children,
  };
}
const p = (key: string, words: string) => block(key, { type: "paragraph", inline: [text(words)] });

/** A paragraph, then a callout of `kind` titled `title` with two paragraphs. */
function calloutPage(kind = "note", title = "Before you go"): PageDocument {
  return {
    schema: "nido.page-document.v1",
    pageId: "id",
    revision: "r",
    text: "",
    bom: false,
    writable: true,
    frontmatter: null,
    metadata: { role: null, issues: [] },
    blocks: [
      p("b0", "Packing."),
      block("b1", { type: "callout", kind, title: title === "" ? [] : [text(title)] }, [
        p("b1.0", "Check the poles."),
        p("b1.1", "Pack the stakes."),
      ]),
    ],
  };
}

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
});

function editing(document = calloutPage()) {
  editor = new Editor({
    extensions: [...pageExtensions(), PageTyping],
    content: pageDocumentToTiptap(document, links),
  });
  return editor;
}

const calloutAt = (shown: Editor) => shown.state.doc.child(0).nodeSize;

describe("a callout's kinds", () => {
  it("are the five a callout is written with, by name", () => {
    expect(CALLOUT_KINDS.map(({ kind, label }) => [kind, label])).toEqual([
      ["note", "Note"],
      ["tip", "Tip"],
      ["important", "Important"],
      ["warning", "Warning"],
      ["caution", "Caution"],
    ]);
  });

  it.each(CALLOUT_KINDS.map(({ kind }) => kind))(
    "changing a note to %s changes the kind alone, and the save sends it with the body kept",
    (kind) => {
      const shown = editing();
      const start = shown.state.doc;
      shown.view.dispatch(changeCalloutKind(shown.state, calloutAt(shown), kind));
      const callout = shown.state.doc.child(1);
      expect(callout.attrs.kind).toBe(kind);
      expect(callout.textContent).toBe(start.child(1).textContent);
      const edits = pageEditsSince(start, shown.state.doc);
      if (kind === "note") expect(edits).toEqual([]);
      else {
        expect(edits).toEqual([
          {
            parent: null,
            from: 1,
            to: 2,
            blocks: [
              {
                kind: "new",
                data: {
                  type: "callout",
                  kind,
                  title: [{ type: "text", value: "Before you go" }],
                },
                continues: "b1",
                children: [
                  { kind: "keep", key: "b1.0" },
                  { kind: "keep", key: "b1.1" },
                ],
              },
            ],
          },
        ]);
      }
    },
  );

  it("a kind Nido doesn't offer keeps its name until it's changed, and undo brings it back", () => {
    const shown = editing(calloutPage("danger"));
    expect(shown.view.dom.querySelector(".nido-callout-kind")?.textContent).toBe("Danger");
    shown.view.dispatch(changeCalloutKind(shown.state, calloutAt(shown), "caution"));
    expect(shown.view.dom.querySelector(".nido-callout-kind")?.textContent).toBe("Caution");
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.child(1).attrs.kind).toBe("danger");
  });
});

describe("turning a callout into a quote", () => {
  it("keeps its title as the quote's first line and its body after it, in one undo step", () => {
    const shown = editing();
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoQuote(shown.state, calloutAt(shown)));
    const quote = shown.state.doc.child(1);
    expect(quote.type.name).toBe("blockquote");
    const lines: string[] = [];
    quote.forEach((child) => lines.push(`${child.type.name}: ${child.textContent}`));
    expect(lines).toEqual([
      "paragraph: Before you go",
      "paragraph: Check the poles.",
      "paragraph: Pack the stakes.",
    ]);
    undo(shown.state, shown.view.dispatch);
    expect(shown.state.doc.eq(start)).toBe(true);
  });

  it("with no title, the quote is the body alone; the save sends a quote with the body kept", () => {
    const shown = editing(calloutPage("tip", ""));
    const start = shown.state.doc;
    shown.view.dispatch(turnIntoQuote(shown.state, calloutAt(shown)));
    expect(shown.state.doc.child(1).textContent).toBe("Check the poles.Pack the stakes.");
    expect(pageEditsSince(start, shown.state.doc)).toEqual([
      {
        parent: null,
        from: 1,
        to: 2,
        blocks: [
          {
            kind: "new",
            data: { type: "quote" },
            continues: "b1",
            children: [
              { kind: "keep", key: "b1.0" },
              { kind: "keep", key: "b1.1" },
            ],
          },
        ],
      },
    ]);
  });
});

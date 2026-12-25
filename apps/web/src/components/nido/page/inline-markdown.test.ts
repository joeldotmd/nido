import { getSchema } from "@tiptap/react";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { keepAsMarkdown } from "./inline-markdown";
import { pageExtensions } from "./page-schema";

const schema = getSchema(pageExtensions());

/** A node or mark as JSON. */
type Json = { type: string; text?: string; marks?: Json[]; attrs?: Record<string, unknown> };

const words = (text: string, ...marks: Json[]): Json => ({
  type: "text",
  text,
  marks,
});

/** What `keepAsMarkdown` makes of a paragraph holding `content`, all of it. */
function kept(content: Json[]) {
  const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph", content }] });
  const { tr } = EditorState.create({ doc });
  keepAsMarkdown(tr, 1, tr.doc.firstChild!.nodeSize - 1);
  const paragraph = tr.doc.firstChild!;
  return { text: paragraph.textContent, nodes: paragraph.childCount, changed: tr.docChanged };
}

describe("keepAsMarkdown", () => {
  it.each([
    ["italic", [words("it", { type: "italic" })], "*it*"],
    ["strikethrough", [words("gone", { type: "strike" })], "~~gone~~"],
    ["underline", [words("under", { type: "underline" })], "<u>under</u>"],
    ["bold italic", [words("both", { type: "bold" }, { type: "italic" })], "***both***"],
    ["code", [words("a + b", { type: "code" })], "`a + b`"],
    ["code holding a backtick", [words("a`b", { type: "code" })], "``a`b``"],
    ["code starting with a backtick", [words("`a", { type: "code" })], "`` `a ``"],
    [
      "a link with a title",
      [words("t", { type: "nidoLink", attrs: { href: "x", rawHref: "x", rawTitle: 'say "hi"' } })],
      '[t](x "say \\"hi\\"")',
    ],
    ["a line break", [words("one"), { type: "hardBreak" }, words("two")], "one\ntwo"],
    ["inline HTML", [words("a "), { type: "nidoHtml", attrs: { source: "<kbd>" } }], "a <kbd>"],
    [
      "text written as Markdown",
      [words("[[x]]", { type: "nidoWritten", attrs: { kind: "wiki-link" } })],
      "[[x]]",
    ],
  ])("writes %s as its Markdown, in one piece of text", (_name, content, markdown) => {
    expect(kept(content)).toEqual({ text: markdown, nodes: 1, changed: true });
  });

  it("leaves plain text as it is, its signs included", () => {
    expect(kept([words("a*b* and [c]")])).toEqual({
      text: "a*b* and [c]",
      nodes: 1,
      changed: false,
    });
  });
});

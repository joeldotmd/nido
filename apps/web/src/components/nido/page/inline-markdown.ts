import type { EditInline } from "@nido/core/content-contract";
import type { Transaction } from "@tiptap/pm/state";
import { editInline } from "./tiptap-to-page-blocks";

/**
 * Inline content as the Markdown that writes it, as plain text. It's for a block made into code,
 * which holds only text, so nothing in it is lost.
 */
function markdownOf(items: EditInline[]): string {
  return items
    .map((item) => {
      switch (item.type) {
        case "text":
          return item.value;
        case "emphasis":
          return `*${markdownOf(item.children)}*`;
        case "strong":
          return `**${markdownOf(item.children)}**`;
        case "underline":
          return `<u>${markdownOf(item.children)}</u>`;
        case "strike":
          return `~~${markdownOf(item.children)}~~`;
        case "code":
          return codeSpan(item.value);
        case "link": {
          const title = item.title === null ? "" : ` "${item.title.replaceAll('"', '\\"')}"`;
          return `[${markdownOf(item.children)}](${item.href}${title})`;
        }
        case "break":
          return "\n";
        case "wiki-link":
        case "image":
        case "html":
          return item.source;
      }
    })
    .join("");
}

/** `value` between backticks, more of them than any run inside it, spaced where one touches. */
function codeSpan(value: string): string {
  const longest = Math.max(0, ...(value.match(/`+/gu) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const space = value.startsWith("`") || value.endsWith("`") ? " " : "";
  return `${fence}${space}${value}${space}${fence}`;
}

/**
 * Replaces the inline content from `from` to `to`, which must be inside one textblock of `tr`'s
 * document, with the Markdown that writes it, as plain text. Call it before a block becomes code:
 * code holds only text and would drop the rest.
 */
export function keepAsMarkdown(tr: Transaction, from: number, to: number): void {
  if (from >= to) return;
  const $from = tr.doc.resolve(from);
  const content = $from.parent.copy(tr.doc.slice(from, to).content);
  const markdown = markdownOf(editInline(content));
  let plain = true;
  content.forEach((child) => {
    if (!child.isText || child.marks.length > 0) plain = false;
  });
  if (plain) return;
  if (markdown === "") tr.delete(from, to);
  else tr.replaceWith(from, to, tr.doc.type.schema.text(markdown));
}

import type { PageBlock, PageInline } from "@nido/core/content-contract";

/** Longer than any screen's line. */
const LINE_LENGTH = 400;

function inlineText(inline: readonly PageInline[]): string {
  return inline
    .map((part) => {
      switch (part.type) {
        case "text":
        case "code":
          return part.value;
        case "emphasis":
        case "strong":
        case "strike":
        case "underline":
        case "link":
          return inlineText(part.children);
        case "wiki-link":
          return part.label ?? part.target;
        case "image":
          return part.alt;
        case "break":
          return " ";
        case "html":
          return "";
      }
    })
    .join("");
}

function ownText({ data }: PageBlock): string {
  switch (data.type) {
    case "heading":
    case "paragraph":
    case "list-item":
      return inlineText(data.inline);
    case "callout":
      return inlineText(data.title);
    case "code":
      return data.text;
    case "table":
      return data.rows.flatMap((row) => row.map(inlineText)).join(" ");
    default:
      return "";
  }
}

/** The start of a page's text on one line, without its formatting; empty when it has no words. */
export function textLine(blocks: readonly PageBlock[]): string {
  let line = "";
  const add = (block: PageBlock) => {
    if (line.length >= LINE_LENGTH) return;
    line = `${line} ${ownText(block)}`.replace(/\s+/gu, " ").trim();
    block.children.forEach(add);
  };
  blocks.forEach(add);
  return line;
}

import type { PhrasingContent } from "mdast";
import type { ParsedInline } from "./markdown-parser.js";
import { rangeOf } from "./mdast-positions.js";

/**
 * Maps phrasing content. Kinds without their own type, such as references, stay as their source
 * text; `<u>…</u>` reads as underline (`underlined`).
 */
export function inlineFrom(nodes: PhrasingContent[], source: string): ParsedInline[] {
  return underlined(
    nodes.map((node): ParsedInline => {
      const range = rangeOf(node);
      switch (node.type) {
        case "text":
          return { type: "text", value: node.value, range };
        case "emphasis":
        case "strong":
          return { type: node.type, children: inlineFrom(node.children, source), range };
        case "delete":
          return { type: "strike", children: inlineFrom(node.children, source), range };
        case "inlineCode":
          return { type: "code", value: node.value, range };
        case "link":
          return {
            type: "link",
            href: node.url,
            title: node.title ?? null,
            children: inlineFrom(node.children, source),
            range,
            targetRange: node.data?.targetRange ?? null,
          };
        case "wikiLink":
          return {
            type: "wiki-link",
            target: node.value,
            label: node.label,
            range,
            targetRange: node.targetRange,
          };
        case "image":
          return {
            type: "image",
            src: node.url,
            alt: node.alt ?? "",
            range,
            targetRange: node.data?.targetRange ?? null,
          };
        case "break":
          return { type: "break", range };
        case "html":
          return { type: "html", value: node.value, range };
        default:
          return { type: "text", value: source.slice(range.start, range.end), range };
      }
    }),
  );
}

/** The tags underline is written with: lowercase, nothing else in them, as Nido writes them. */
const UNDERLINE_OPEN = "<u>";
const UNDERLINE_CLOSE = "</u>";

const isTag = (item: ParsedInline, tag: string) => item.type === "html" && item.value === tag;

/**
 * Pair only an exact `<u>` with the `</u>` that closes it in the same run of inline content. A tag
 * with no partner, or a pair around nothing, stays HTML.
 */
function underlined(items: ParsedInline[]): ParsedInline[] {
  const result: ParsedInline[] = [];
  /** Where in `result` each `<u>` not yet closed is. */
  const open: number[] = [];
  for (const item of items) {
    const start = isTag(item, UNDERLINE_CLOSE) ? open.pop() : undefined;
    const opening = start === undefined ? undefined : result[start];
    if (start !== undefined && opening !== undefined && result.length > start + 1) {
      const children = result.splice(start + 1);
      result[start] = {
        type: "underline",
        children,
        range: { start: opening.range.start, end: item.range.end },
      };
      continue;
    }
    if (isTag(item, UNDERLINE_OPEN)) open.push(result.length);
    result.push(item);
  }
  return result;
}

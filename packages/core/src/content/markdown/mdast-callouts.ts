import type { ParsedBlock, ParsedInline, SourceRange } from "./markdown-parser.js";
import { lineEnd, spanOf } from "./mdast-positions.js";

/**
 * A fold marker needs whitespace or a line ending after it. Otherwise the sign belongs to the
 * title, as in `-5 degrees`.
 */
const CALLOUT = /^ {0,3}> ?\[!(\w+)\](?:[-+](?=[ \t]|$))?[ \t]*(.*)$/u;
/** What precedes a paragraph's text on a continuation line inside quotes. */
const QUOTE_LINE_PREFIX = /^[ \t>]*/u;
const LINE_END_SPACE = /[ \t\r]*$/u;

export type Callout = { kind: string; title: ParsedInline[]; children: ParsedBlock[] };

/** Where the callout's title and body start and end, as offsets into the source. */
type CalloutLines = { titleStart: number; titleEnd: number; bodyStart: number };

function textPart(start: number, end: number, value: string): ParsedInline {
  return { type: "text", value, range: { start, end } };
}

/**
 * Drop the title's trailing break. Split text at the line boundary but keep crossing markup intact
 * in the body.
 */
function splitTitle(
  inline: ParsedInline[],
  { titleStart, titleEnd, bodyStart }: CalloutLines,
): { title: ParsedInline[]; body: ParsedInline[] } {
  const title: ParsedInline[] = [];
  const body: ParsedInline[] = [];
  for (const item of inline) {
    const { start, end } = item.range;
    if (start >= bodyStart) body.push(item);
    else if (end <= titleEnd) {
      if (end <= titleStart) continue;
      if (item.type !== "text" || start >= titleStart) title.push(item);
      else title.push(textPart(titleStart, end, item.value.slice(titleStart - start)));
    } else if (item.type === "text") {
      const lineBreak = item.value.indexOf("\n");
      const head = item.value
        .slice(Math.max(0, titleStart - start), lineBreak === -1 ? undefined : lineBreak)
        .trimEnd();
      if (head && start < titleEnd) {
        title.push(textPart(Math.max(start, titleStart), titleEnd, head));
      }
      if (lineBreak !== -1) body.push(textPart(bodyStart, end, item.value.slice(lineBreak + 1)));
    } else if (item.type !== "break") body.push(item);
  }
  return { title, body };
}

/**
 * Only a first-line `[!KIND]` starts a callout. The remaining inline content on that line becomes
 * its title. Plain quotes return null.
 */
export function calloutFrom(
  source: string,
  range: SourceRange,
  children: ParsedBlock[],
): Callout | null {
  const firstLineEnd = lineEnd(source, range.start, range.end);
  const callout = CALLOUT.exec(source.slice(range.start, firstLineEnd).replace(/\r$/u, ""));
  if (!callout?.[1]) return null;

  const kind = callout[1].toLowerCase();
  const titleText = callout[2] ?? "";
  const titleStart = range.start + callout[0].length - titleText.length;
  const titleEnd =
    firstLineEnd - (LINE_END_SPACE.exec(source.slice(titleStart, firstLineEnd))?.[0].length ?? 0);
  const nextLine = Math.min(firstLineEnd + 1, range.end);
  const prefix = QUOTE_LINE_PREFIX.exec(
    source.slice(nextLine, lineEnd(source, nextLine, range.end)),
  );
  const lines = { titleStart, titleEnd, bodyStart: nextLine + (prefix?.[0].length ?? 0) };

  const [first, ...rest] = children;
  if (!first || first.type !== "paragraph" || first.range.start >= titleEnd) {
    return { kind, title: [], children };
  }
  const { title, body } = splitTitle(first.inline ?? [], lines);
  if (body.length === 0) return { kind, title, children: rest };

  const paragraph: SourceRange = {
    start: Math.min(lines.bodyStart, ...body.map((item) => item.range.start)),
    end: first.range.end,
  };
  const contentRange = spanOf(
    body.map((item) => item.range),
    { start: paragraph.end, end: paragraph.end },
  );
  return {
    kind,
    title,
    children: [{ ...first, range: paragraph, contentRange, inline: body }, ...rest],
  };
}

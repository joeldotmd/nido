import type { Nodes, Parent, Text } from "mdast";
import type { Extension as FromMarkdownExtension } from "mdast-util-from-markdown";

type Point = NonNullable<Nodes["position"]>["start"];

/**
 * GFM can split text into links after parsing and lose source positions. Wrap its transform to
 * recover ranges from the original node. Escapes and character references can shift offsets, but
 * ranges stay ordered and inside that node.
 */
export function autolinkPositions(source: string): {
  before: FromMarkdownExtension;
  after: FromMarkdownExtension;
} {
  const originals = new Map<Parent, Nodes[]>();
  return {
    before: {
      transforms: [
        (tree) => {
          eachParent(tree, (parent) => {
            if (parent.children.some((child) => child.type === "text")) {
              originals.set(parent, [...parent.children]);
            }
          });
        },
      ],
    },
    after: {
      transforms: [
        () => {
          for (const [parent, before] of originals) {
            placeReplacements(parent, before, source);
            keepEscapedAsText(parent, before, source);
          }
        },
      ],
    },
  };
}

function eachParent(node: Nodes, visit: (parent: Parent) => void): void {
  if (!("children" in node)) return;
  visit(node);
  for (const child of node.children) eachParent(child, visit);
}

/** Finds each text node in `before` that is gone from `parent` and places the nodes now there. */
function placeReplacements(parent: Parent, before: Nodes[], source: string): void {
  const now: Nodes[] = parent.children;
  if (now.every((child) => child.position)) return;
  let next = 0;
  before.forEach((original, index) => {
    if (now[next] === original) {
      next += 1;
      return;
    }
    const kept = before[index + 1];
    const replacements: Nodes[] = [];
    while (next < now.length && now[next] !== kept) replacements.push(now[next++]!);
    if (original.type === "text") placeInside(replacements, original, source);
  });
}

/** A link's source whose first colon or dot is escaped: `https\\://` or `www\\.`. */
const ESCAPED_START = /^[^:.]*\\[:.]/u;

/**
 * GFM can make a link of a URL whose start is escaped, which says it's text. Turn it back into
 * text and join it with the text around it.
 */
function keepEscapedAsText(parent: Parent, before: Nodes[], source: string): void {
  const children: Nodes[] = [];
  // The text nodes an escaped link is in, which the text after it joins too.
  const joined = new Set<Nodes>();
  for (const child of parent.children as Nodes[]) {
    const escaped =
      child.type === "link" &&
      !before.includes(child) &&
      ESCAPED_START.test(source.slice(child.position?.start.offset, child.position?.end.offset));
    const node: Nodes = escaped ? { ...asText(child), position: child.position } : child;
    const last = children[children.length - 1];
    if (last?.type === "text" && node.type === "text" && (escaped || joined.has(last))) {
      last.value += node.value;
      if (last.position && node.position) last.position.end = node.position.end;
      joined.add(last);
    } else {
      children.push(node);
      if (escaped) joined.add(node);
    }
  }
  parent.children = children as Parent["children"];
}

/** A link as the text it shows. */
function asText(link: Nodes): Text {
  return { type: "text", value: "children" in link ? link.children.map(textOf).join("") : "" };
}

const textOf = (node: Nodes): string =>
  "children" in node ? node.children.map(textOf).join("") : "value" in node ? node.value : "";

/** The length of the text a node shows, which GFM's split keeps equal to the replaced text. */
function shownLength(node: Nodes): number {
  if ("children" in node) return node.children.reduce((sum, child) => sum + shownLength(child), 0);
  return "value" in node ? node.value.length : 0;
}

function placeInside(replacements: Nodes[], original: Text, source: string): void {
  const start = original.position?.start;
  const end = original.position?.end.offset;
  if (start?.offset === undefined || end === undefined) return;
  const offsetOf = valueToSource(original.value, source, start.offset, end);
  const pointAt = pointsFrom(source, start);

  const place = (node: Nodes, from: number) => {
    const to = from + shownLength(node);
    if (!node.position) {
      const startOffset = offsetOf(from);
      // The character after the last one shown, so skipped source doesn't run into the next node.
      const endOffset = to > from ? offsetOf(to - 1) + 1 : startOffset;
      node.position = { start: pointAt(startOffset), end: pointAt(Math.min(endOffset, end)) };
    }
    if ("children" in node) {
      let at = from;
      for (const child of node.children) {
        place(child, at);
        at += shownLength(child);
      }
    }
    return to;
  };
  let at = 0;
  for (const node of replacements) at = place(node, at);
}

/**
 * Allow room for character references and line prefixes while bounding the cost of a failed match.
 */
const LOOK_AHEAD = 64;

/**
 * Match in order across indentation, quote markers, and escapes. Use the next source character
 * when a decoded character has no nearby match.
 */
function valueToSource(
  value: string,
  source: string,
  start: number,
  end: number,
): (index: number) => number {
  const offsets: number[] = [];
  let at = start;
  for (const character of value) {
    const limit = Math.min(end, at + LOOK_AHEAD);
    let found = at;
    while (found < limit && !source.startsWith(character, found)) found += 1;
    const offset = found < limit ? found : Math.min(at, end - 1);
    // A surrogate pair is one character here and two UTF-16 units in both strings.
    for (let unit = 0; unit < character.length; unit += 1) offsets.push(offset + unit);
    at = offset + character.length;
  }
  return (index) => offsets[index] ?? end;
}

/** A point for each offset, counted from `start`. Offsets come in order, so it reads ahead once. */
function pointsFrom(source: string, start: Point): (offset: number) => Point {
  let point = { ...start, offset: start.offset ?? 0 };
  return (offset) => {
    if (offset < point.offset) point = { ...start, offset: start.offset ?? 0 };
    while (point.offset < offset) {
      if (source[point.offset] === "\n")
        point = { line: point.line + 1, column: 1, offset: point.offset + 1 };
      else point = { ...point, column: point.column + 1, offset: point.offset + 1 };
    }
    return { ...point };
  };
}

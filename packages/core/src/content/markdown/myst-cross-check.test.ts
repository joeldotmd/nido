import { describe, expect, test } from "bun:test";
import type { Node, Parent } from "mdast";
import { mystParse } from "myst-parser";
import type { ParsedBlock } from "./markdown-parser.js";
import { parserContractCases, type ExpectedBlock } from "./markdown-parser.contract.js";
import { mdastParser } from "./mdast-parser.js";

/** A fence as both parsers can describe it: name, first and last line (from 1), nesting depth. */
type Fence = { name: string; lines: [number, number]; depth: number };

type MystDirective = Node & { type: "mystDirective"; name: string; value?: string };

const isDirective = (node: Node): node is MystDirective => node.type === "mystDirective";
const isParent = (node: Node): node is Parent => "children" in node;

/** Reparse unknown directives to find nested fences because MyST leaves their bodies as text. */
function mystFences(source: string, lineOffset = 0, depth = 0): Fence[] {
  const fences: Fence[] = [];
  const visit = (node: Node, nested: number) => {
    if (isDirective(node) && node.position) {
      const start = node.position.start.line + lineOffset;
      fences.push({
        name: node.name,
        lines: [start, node.position.end.line + lineOffset],
        depth: nested,
      });
      const known = isParent(node) && node.children.length > 0;
      if (!known) fences.push(...mystFences(node.value ?? "", start, nested + 1));
    }
    const inner = isDirective(node) ? nested + 1 : nested;
    if (isParent(node)) for (const child of node.children) visit(child, inner);
  };
  visit(mystParse(source), depth);
  return fences;
}

function ourFences(blocks: ParsedBlock[], source: string, depth = 0): Fence[] {
  const lineOf = (offset: number) => source.slice(0, offset).split("\n").length;
  return blocks.flatMap((block) => {
    if (block.type !== "colon-fence") return ourFences(block.children, source, depth);
    // The fence's own first line, after any ID comment.
    const start = block.idMarker ? block.idMarker.range.end + 1 : block.range.start;
    const end = start + source.slice(start, block.range.end).trimEnd().length;
    const fence: Fence = {
      name: String(block.attributes.name),
      lines: [lineOf(start), lineOf(end)],
      depth,
    };
    return [fence, ...ourFences(block.children, source, depth + 1)];
  });
}

const fences = (blocks: ExpectedBlock[]): ExpectedBlock[] =>
  blocks.flatMap((block) => [
    ...(block.type === "colon-fence" ? [block] : []),
    ...fences(block.children ?? []),
  ]);

/** MyST has no notion of an unclosed fence, so only cases where every fence closes are checked. */
const closedFenceCases = parserContractCases.filter(({ blocks }) => {
  const all = fences(blocks);
  return all.length > 0 && all.every((fence) => fence.issue !== "malformed-fence");
});

describe("colon fences match MyST", () => {
  test("there are fixtures to check", () => {
    expect(closedFenceCases.length).toBeGreaterThan(1);
  });

  for (const { name, source, bodyStart = 0 } of closedFenceCases) {
    test(name, () => {
      expect(ourFences(mdastParser.parse(source, bodyStart), source)).toEqual(mystFences(source));
    });
  }

  test("a fence inside a list item", () => {
    const source = "- item\n\n  :::{tip}\n  In a list\n  :::\n";
    expect(ourFences(mdastParser.parse(source, 0), source)).toEqual(mystFences(source));
  });
});

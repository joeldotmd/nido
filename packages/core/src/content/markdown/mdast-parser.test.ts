import { describe, expect, test } from "bun:test";
import type { ParsedBlock, ParsedInline, SourceRange } from "./markdown-parser.js";
import {
  parserContractCases,
  type ExpectedBlock,
  type ExpectedInline,
} from "./markdown-parser.contract.js";
import { mdastParser } from "./mdast-parser.js";

const slice = (source: string, range: SourceRange) => source.slice(range.start, range.end);

/** The actual inline, cut down to the fields the expectation names. */
function inlineShape(item: ParsedInline, expected: ExpectedInline, source: string): ExpectedInline {
  const shape: ExpectedInline = { type: item.type, text: slice(source, item.range) };
  for (const key of ["value", "href", "title", "target", "label"] as const) {
    if (key in expected) shape[key] = Reflect.get(item, key);
  }
  if ("targetText" in expected) {
    const range: SourceRange | null = "targetRange" in item ? item.targetRange : null;
    shape.targetText = range ? slice(source, range) : null;
  }
  if (expected.children && "children" in item) {
    shape.children = inlinesShape(item.children, expected.children, source);
  }
  return shape;
}

function inlinesShape(items: ParsedInline[], expected: ExpectedInline[], source: string) {
  return items.map((item, index) =>
    inlineShape(item, expected[index] ?? { type: item.type, text: "" }, source),
  );
}

/** The actual block, cut down to the fields the expectation names. */
function blockShape(block: ParsedBlock, expected: ExpectedBlock, source: string): ExpectedBlock {
  const shape: ExpectedBlock = { type: block.type, text: slice(source, block.range) };
  if (expected.start !== undefined) shape.start = block.range.start;
  if (expected.content !== undefined) shape.content = slice(source, block.contentRange);
  if (expected.id !== undefined) shape.id = block.idMarker?.id ?? null;
  if (expected.attributes) shape.attributes = block.attributes;
  if (expected.inline) shape.inline = inlinesShape(block.inline ?? [], expected.inline, source);
  if (expected.value !== undefined) shape.value = block.value ?? undefined;
  if (expected.children) shape.children = blocksShape(block.children, expected.children, source);
  if (expected.issue !== undefined) shape.issue = block.issue?.code ?? null;
  return shape;
}

function blocksShape(blocks: ParsedBlock[], expected: ExpectedBlock[], source: string) {
  return blocks.map((block, index) =>
    blockShape(block, expected[index] ?? { type: block.type, text: "" }, source),
  );
}

describe("the mdast parser", () => {
  for (const contractCase of parserContractCases) {
    test(contractCase.name, () => {
      const { source, bodyStart = 0, blocks } = contractCase;
      const parsed = mdastParser.parse(source, bodyStart);
      expect(blocksShape(parsed, blocks, source)).toEqual(blocks);
    });
  }

  test("an ID marker's range covers the comment", () => {
    const id = "019a4b2e-0000-7000-8000-0000000000a1";
    const source = `<!-- nido:block-id=${id} -->\nText\n`;
    const [paragraph] = mdastParser.parse(source, 0);
    expect(paragraph?.idMarker).toEqual({ id, range: { start: 0, end: source.indexOf("\n") } });
    expect(paragraph?.contentRange).toEqual({
      start: source.indexOf("Text"),
      end: source.length - 1,
    });
  });
});

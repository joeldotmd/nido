import { describe, expect, test } from "bun:test";
import { bodyNesting, MAX_BLOCK_DEPTH, MAX_FORMATTING_DEPTH } from "./page-save-routes.js";

const formattingDepth = (body: unknown) => bodyNesting(body).formatting;

/** "deep" inside `depth` marks, each inside the one before. */
function marks(depth: number): object[] {
  let inline: object = { type: "text", value: "deep" };
  for (let level = 0; level < depth; level += 1) inline = { type: "strong", children: [inline] };
  return [inline];
}

/** A paragraph with one mark, inside `depth - 1` quotes: `depth` blocks in all. */
function blocks(depth: number, kind = "new"): object {
  let block: object = { kind, data: { type: "paragraph", inline: marks(1) }, children: [] };
  for (let level = 1; level < depth; level += 1) {
    block = { kind: "new", data: { type: "quote" }, children: [block] };
  }
  return block;
}

const save = (data: object) => ({
  edits: [{ parent: null, from: 0, to: 1, blocks: [{ kind: "new", data, children: [] }] }],
});

describe("bodyNesting: formatting", () => {
  test("counts marks and links inside each other", () => {
    expect(formattingDepth(save({ type: "paragraph", inline: marks(5) }))).toBe(5);
    const link = { type: "link", href: "x", title: null, children: marks(2) };
    expect(
      formattingDepth(
        save({ type: "paragraph", inline: [{ type: "emphasis", children: [link] }] }),
      ),
    ).toBe(4);
  });

  test("reads every field of a block's data, as a table's cells will be", () => {
    const table = {
      type: "table",
      rows: [{ cells: [{ inline: [] }, { inline: marks(MAX_FORMATTING_DEPTH + 1) }] }],
    };
    expect(formattingDepth(save(table))).toBeGreaterThan(MAX_FORMATTING_DEPTH);
  });

  test("doesn't count blocks inside blocks as formatting", () => {
    expect(
      formattingDepth({ edits: [{ parent: null, from: 0, to: 1, blocks: [blocks(30)] }] }),
    ).toBe(1);
  });

  test("stops at the first place past the limit, however deep the body goes", () => {
    expect(formattingDepth(save({ type: "paragraph", inline: marks(100_000) }))).toBe(
      MAX_FORMATTING_DEPTH + 1,
    );
  });

  test("takes a body of any shape", () => {
    for (const body of [
      null,
      "text",
      5,
      [],
      {},
      { edits: "no" },
      { edits: [null, { blocks: 1 }] },
    ]) {
      expect(formattingDepth(body)).toBe(0);
    }
  });
});

describe("bodyNesting: blocks", () => {
  const edit = (...top: object[]) => ({ edits: [{ parent: null, from: 0, to: 1, blocks: top }] });

  test("counts blocks inside blocks, the outermost as 1", () => {
    expect(bodyNesting(edit(blocks(1))).blocks).toBe(1);
    expect(bodyNesting(edit(blocks(MAX_BLOCK_DEPTH))).blocks).toBe(MAX_BLOCK_DEPTH);
    expect(bodyNesting(edit(blocks(3), blocks(7))).blocks).toBe(7);
  });

  test("counts kept and exact blocks, and not a callout's kind", () => {
    const inside = (child: object) => ({ kind: "new", data: { type: "quote" }, children: [child] });
    expect(bodyNesting(edit(inside({ kind: "keep", key: "b1" }))).blocks).toBe(2);
    expect(bodyNesting(edit(inside({ kind: "exact", text: "x", front: "" }))).blocks).toBe(2);
    const callout = {
      kind: "new",
      data: { type: "callout", kind: "note", title: [] },
      children: [],
    };
    expect(bodyNesting(edit(callout)).blocks).toBe(1);
  });

  test("stops at the first block past the limit, however deep the body goes", () => {
    expect(bodyNesting(edit(blocks(100_000))).blocks).toBe(MAX_BLOCK_DEPTH + 1);
  });
});

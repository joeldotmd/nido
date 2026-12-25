import { describe, expect, it } from "bun:test";
import type { DiffChunk } from "@nido/core";
import { renderDiff } from "./setup-review.js";
import { danger, secondary, success } from "./style.js";

describe("CLI UI: renderDiff", () => {
  it("formats added lines with green, removed with red, and unchanged with dim", () => {
    const chunks: DiffChunk[] = [
      {
        value: "unchanged line\n",
        added: false,
        removed: false,
      },
      {
        value: "new line\n",
        added: true,
        removed: false,
      },
      {
        value: "old line\n",
        added: false,
        removed: true,
      },
    ];

    const printed: string[] = [];
    renderDiff(chunks, (line) => printed.push(line));

    expect(printed[0]).toBe("");
    expect(printed).toContain(secondary("  unchanged line"));
    expect(printed).toContain(success("+ new line"));
    expect(printed).toContain(danger("- old line"));
    expect(printed[printed.length - 1]).toBe("");
  });
});

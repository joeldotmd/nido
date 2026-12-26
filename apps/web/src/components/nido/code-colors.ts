import type { CodeLines } from "@nido/ui/syntax";

/** Start and end offsets for one syntax color class. */
export type ColorRun = { from: number; to: number; className: string };

/**
 * Map token offsets to `nido-syntax-*` classes. Discard the runs if the total length,
 * including line breaks, differs from `code.length`. Equal lengths pass even if the text differs.
 */
export function colorRuns(lines: CodeLines, code: string): ColorRun[] {
  const runs: ColorRun[] = [];
  let offset = 0;
  lines.forEach((line, index) => {
    if (index > 0) offset += 1;
    for (const { content, color } of line) {
      const name = color?.match(/^var\(--syntax-([a-z]+)\)$/)?.[1];
      if (content.length > 0 && name !== undefined) {
        runs.push({ from: offset, to: offset + content.length, className: `nido-syntax-${name}` });
      }
      offset += content.length;
    }
  });
  return offset === code.length ? runs : [];
}

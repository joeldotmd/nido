import type { SourceRange } from "./markdown/markdown-parser.js";

/** Where a line's own text starts, past the indent and quote marks of the containers it's in. */
export function pastContainers(source: string, lineStart: number): number {
  return lineStart + /^[ \t>]*/u.exec(source.slice(lineStart))![0].length;
}

/**
 * Removes the list indent and quote marks that containers add to each line after the first, as
 * many as the first line has. A line with fewer, like a lazy continuation, loses what it has.
 * CRLF becomes LF.
 */
export function textWithoutContainers(source: string, range: SourceRange): string {
  const lineStart = source.lastIndexOf("\n", range.start - 1) + 1;
  const head = source.slice(lineStart, range.start);
  // What comes before each quote mark on the first line: a list item's marker, or its indent.
  const beforeQuotes = head.split(">").slice(0, -1);
  const indent = head.length - (head.lastIndexOf(">") + 1);
  const lines = source.slice(range.start, range.end).replace(/\r\n/gu, "\n").split("\n");
  return lines
    .map((line, index) => {
      if (index === 0) return line;
      let rest = line;
      for (const before of beforeQuotes) {
        // A quote mark may follow up to three spaces past what came before it on the first line.
        let at = 0;
        while (at < before.length + 3 && (rest[at] === " " || rest[at] === "\t")) at++;
        if (rest[at] !== ">") break;
        rest = rest.slice(at + 1);
      }
      let spaces = 0;
      while (spaces < indent && (rest[spaces] === " " || rest[spaces] === "\t")) spaces++;
      return rest.slice(spaces);
    })
    .join("\n");
}

import { Buffer } from "node:buffer";

/**
 * Convert UTF-16 positions to UTF-8 byte offsets including `base` bytes. Cache line starts to
 * limit rescanning to one line.
 */
export function utf8Offsets(text: string, base = 0): (offset: number) => number {
  const lineStarts = [0];
  const lineBytes = [base];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
    const start = lineStarts[lineStarts.length - 1]!;
    lineBytes.push(lineBytes[lineBytes.length - 1]! + Buffer.byteLength(text.slice(start, at + 1)));
    lineStarts.push(at + 1);
  }
  return (offset) => {
    // The last line starting at or before the offset.
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return lineBytes[low]! + Buffer.byteLength(text.slice(lineStarts[low], offset));
  };
}

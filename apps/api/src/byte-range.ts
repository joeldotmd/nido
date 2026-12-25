import type { ByteRange } from "@nido/core";

/**
 * Reads a `Range` header. Null means serve the whole file: no header, another unit, or several
 * ranges, which a 200 with the whole file answers. "invalid" is a `bytes=` header that can't be
 * read, which is answered with 416.
 */
export function parseByteRange(header: string | undefined): ByteRange | null | "invalid" {
  if (header === undefined) return null;
  const match = /^\s*bytes\s*=(.*)$/i.exec(header);
  if (!match) return null;
  const specs = match[1]!.split(",");
  if (specs.length > 1) return null;
  const spec = /^\s*(\d*)-(\d*)\s*$/.exec(specs[0]!);
  if (!spec) return "invalid";
  const [, start, end] = spec;
  // An end past the file stops at its last byte, and a suffix longer than the file is the whole
  // file, however many digits either has.
  const capped = (digits: string) => Math.min(Number(digits), Number.MAX_SAFE_INTEGER);
  if (start === "") return end === "" ? "invalid" : { suffixLength: capped(end!) };
  if (end === "") return { start: Number(start) };
  return { start: Number(start), end: capped(end!) };
}

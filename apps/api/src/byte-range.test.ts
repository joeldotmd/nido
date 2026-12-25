import { describe, expect, test } from "bun:test";
import { parseByteRange } from "./byte-range.js";

describe("parseByteRange", () => {
  test("reads one range, open-ended range or suffix", () => {
    expect(parseByteRange("bytes=0-99")).toEqual({ start: 0, end: 99 });
    expect(parseByteRange("bytes=5-")).toEqual({ start: 5 });
    expect(parseByteRange("bytes=-10")).toEqual({ suffixLength: 10 });
    expect(parseByteRange(" Bytes = 2-3 ")).toEqual({ start: 2, end: 3 });
    expect(parseByteRange("bytes=0-99999999999999999999")).toEqual({
      start: 0,
      end: Number.MAX_SAFE_INTEGER,
    });
    expect(parseByteRange("bytes=-99999999999999999999")).toEqual({
      suffixLength: Number.MAX_SAFE_INTEGER,
    });
  });

  test("serves the whole file for no header, another unit or several ranges", () => {
    expect(parseByteRange(undefined)).toBeNull();
    expect(parseByteRange("items=0-1")).toBeNull();
    expect(parseByteRange("bytes=0-1, 4-5")).toBeNull();
  });

  test("refuses a bytes range it can't read", () => {
    for (const header of ["bytes=", "bytes=-", "bytes=a-b", "bytes=1-2-3", "bytes=-1-"]) {
      expect(parseByteRange(header)).toBe("invalid");
    }
  });
});

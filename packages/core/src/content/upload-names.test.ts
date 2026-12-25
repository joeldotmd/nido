import { describe, expect, test } from "bun:test";
import { freeCopyName, UploadError, uploadPathNames } from "./upload-names.js";

const takenFrom =
  (names: string[]) =>
  async (candidate: string): Promise<boolean> =>
    names.includes(candidate);

describe("the free name Keep both saves under", () => {
  test("puts the number before a file's extension, starting at 2", async () => {
    expect(await freeCopyName("report.pdf", false, takenFrom([]))).toBe("report (2).pdf");
    expect(await freeCopyName("archive.tar.gz", false, takenFrom([]))).toBe("archive.tar (2).gz");
    expect(await freeCopyName("Makefile", false, takenFrom([]))).toBe("Makefile (2)");
    expect(await freeCopyName(".env", false, takenFrom([]))).toBe(".env (2)");
  });

  test("puts it at the end of a folder's name, dots and all", async () => {
    expect(await freeCopyName("v1.2", true, takenFrom([]))).toBe("v1.2 (2)");
  });

  test("skips names already taken", async () => {
    const taken = takenFrom(["report (2).pdf", "report (3).pdf"]);
    expect(await freeCopyName("report.pdf", false, taken)).toBe("report (4).pdf");
  });

  test("counts on from a number already in brackets", async () => {
    expect(await freeCopyName("report (2).pdf", false, takenFrom([]))).toBe("report (3).pdf");
    expect(await freeCopyName("photos (9)", true, takenFrom([]))).toBe("photos (10)");
  });

  test("shortens a long name by whole characters so the copy's name fits 255 bytes", async () => {
    const long = `${"a".repeat(250)}.txt`;
    expect(await freeCopyName(long, false, takenFrom([]))).toBe(`${"a".repeat(247)} (2).txt`);
    const accented = `${"é".repeat(125)}.txt`;
    const copy = await freeCopyName(accented, false, takenFrom([]));
    expect(copy).toBe(`${"é".repeat(123)} (2).txt`);
    expect(Buffer.byteLength(copy)).toBeLessThanOrEqual(255);
    const tooLong = freeCopyName(`x.${"e".repeat(252)}`, false, takenFrom([]));
    expect(await tooLong.catch((error: unknown) => error)).toBeInstanceOf(UploadError);
  });
});

describe("a path an upload names", () => {
  test("is its names", () => {
    expect(uploadPathNames("photos/2026/beach.png")).toEqual(["photos", "2026", "beach.png"]);
  });

  test("refuses empty names, `.`, `..`, a backslash and a NUL", () => {
    for (const path of ["", "a//b", "/a", "a/", "./a", "a/../b", "a\\b", "a\0b"]) {
      expect(() => uploadPathNames(path)).toThrow(UploadError);
    }
  });
});

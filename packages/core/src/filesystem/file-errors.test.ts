import { describe, expect, test } from "bun:test";
import { fileErrorCode, plainFileErrorReason } from "./file-errors.js";

function systemError(code: unknown): Error {
  return Object.assign(new Error("EACCES: permission denied, open '/home/someone/x'"), { code });
}

describe("fileErrorCode", () => {
  test("reads a string code and ignores anything else", () => {
    expect(fileErrorCode(systemError("ENOENT"))).toBe("ENOENT");
    expect(fileErrorCode(systemError(13))).toBeUndefined();
    expect(fileErrorCode(new Error("no code"))).toBeUndefined();
    expect(fileErrorCode("EACCES")).toBeUndefined();
    expect(fileErrorCode(null)).toBeUndefined();
  });
});

describe("plainFileErrorReason", () => {
  test("words known codes plainly and never repeats the raw message", () => {
    expect(plainFileErrorReason(systemError("EACCES"))).toBe("permission denied");
    expect(plainFileErrorReason(systemError("ENOTDIR"))).toBe("part of the path isn't a folder");
  });

  test("names an unknown code and words an error without one", () => {
    expect(plainFileErrorReason(systemError("EXDEV"))).toBe("an unexpected error (EXDEV)");
    expect(plainFileErrorReason(new Error("boom"))).toBe("an unexpected error");
  });
});

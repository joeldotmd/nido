import { describe, expect, test } from "bun:test";
import { ifNameTaken, transferIfNameTaken } from "./duplicate-names.js";

describe("what a call does when its item's name is taken", () => {
  test("the call's own choice wins over the setting", () => {
    expect(ifNameTaken("replace", "keep-both")).toBe("replace");
    expect(ifNameTaken("keep-both", "ask")).toBe("keep-both");
    expect(ifNameTaken("merge", "keep-both")).toBe("merge");
  });

  test("with no choice, Keep both keeps both, Replace replaces and Ask every time leaves the client to ask", () => {
    expect(ifNameTaken(undefined, "keep-both")).toBe("keep-both");
    expect(ifNameTaken(undefined, "replace")).toBe("replace");
    expect(ifNameTaken(undefined, "ask")).toBeUndefined();
  });

  test("a move or a copy into another folder follows the setting", () => {
    for (const operation of ["move", "copy"] as const) {
      expect(
        transferIfNameTaken(operation, "inbox/a.md", "archive/a.md", undefined, "keep-both"),
      ).toBe("keep-both");
      expect(
        transferIfNameTaken(operation, "inbox/a.md", "archive/a.md", undefined, "replace"),
      ).toBe("replace");
      expect(
        transferIfNameTaken(operation, "inbox/a.md", "archive/a.md", undefined, "ask"),
      ).toBeUndefined();
    }
  });

  test("a move in its own folder is a rename: refused whatever the setting, unless the call chooses", () => {
    expect(
      transferIfNameTaken("move", "/nest/inbox/a.md", "/nest/inbox/b.md", undefined, "keep-both"),
    ).toBeUndefined();
    expect(transferIfNameTaken("move", "a.md", "b.md", undefined, "keep-both")).toBeUndefined();
    expect(
      transferIfNameTaken("move", "inbox/a.md", "inbox/b.md", undefined, "replace"),
    ).toBeUndefined();
    expect(transferIfNameTaken("move", "inbox/a.md", "inbox/b.md", "replace", "keep-both")).toBe(
      "replace",
    );
  });

  test("a copy in its own folder follows the setting", () => {
    expect(transferIfNameTaken("copy", "inbox/a.md", "inbox/a.md", undefined, "keep-both")).toBe(
      "keep-both",
    );
  });
});

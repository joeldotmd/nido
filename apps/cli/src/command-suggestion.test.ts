import { describe, expect, test } from "bun:test";
import { closestCommand, editDistance, unknownCommandMessage } from "./command-suggestion.js";
import { COMMAND_NAMES } from "./help.js";

describe("command suggestions", () => {
  test("counts the edits between two words", () => {
    expect(editDistance("lst", "list")).toBe(1);
    expect(editDistance("tree", "tree")).toBe(0);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("pagse", "pages")).toBe(1);
  });

  test("suggests the closest command, multi-word ones included", () => {
    expect(closestCommand(["lst"], COMMAND_NAMES)).toBe("list");
    expect(closestCommand(["create:page"], COMMAND_NAMES)).toBe("create page");
    expect(closestCommand(["create:directory"], COMMAND_NAMES)).toBe("create directory");
    expect(closestCommand(["creat", "folder"], COMMAND_NAMES)).toBe("create folder");
    expect(closestCommand(["pagse"], COMMAND_NAMES)).toBe("pages");
    expect(closestCommand(["monitr"], COMMAND_NAMES)).toBe("monitor");
  });

  test("finds a command typed after an extra word", () => {
    expect(closestCommand(["content", "list"], COMMAND_NAMES)).toBe("list");
    expect(closestCommand(["nido", "catalog", "refresh"], COMMAND_NAMES)).toBe("catalog refresh");
  });

  test("prefers fixing the typed command over a later word that names one", () => {
    expect(closestCommand(["lst", "projects"], COMMAND_NAMES)).toBe("list");
    expect(closestCommand(["new", "create", "page", "notes"], COMMAND_NAMES)).toBe("create page");
  });

  test("suggests nothing when no command is close", () => {
    expect(closestCommand(["xyzzy"], COMMAND_NAMES)).toBeUndefined();
    expect(closestCommand(["ab"], COMMAND_NAMES)).toBeUndefined();
    // Two edits from a four-letter name is too far: `remove` isn't `move`.
    expect(closestCommand(["remove", "notes.md"], COMMAND_NAMES)).toBeUndefined();
  });

  test("never suggests recover for remove, though a misspelled recover still finds it", () => {
    expect(closestCommand(["remove"], ["recover"])).toBeUndefined();
    expect(closestCommand(["constructor"], COMMAND_NAMES)).toBeUndefined();
    expect(closestCommand(["recovr"], COMMAND_NAMES)).toBe("recover");
  });

  test("says it in one line, with the suggestion only when there is one", () => {
    expect(unknownCommandMessage("lst", ["lst"], COMMAND_NAMES)).toBe(
      "Unable to run `nido lst`: there's no such command. Did you mean `nido list`? Run `nido --help` to see all commands.",
    );
    expect(unknownCommandMessage("xyzzy", ["xyzzy"], COMMAND_NAMES)).toBe(
      "Unable to run `nido xyzzy`: there's no such command. Run `nido --help` to see all commands.",
    );
  });
});

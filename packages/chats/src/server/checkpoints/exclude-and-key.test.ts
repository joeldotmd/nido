import { describe, expect, test } from "bun:test";
import { alwaysLeftOut, excludeFileText, literalIgnoreRule } from "./exclude";
import { checkpointFolderKey } from "./folder-key";

describe("literalIgnoreRule", () => {
  test.each([
    ["notes.md", "/notes.md"],
    ["build/", "/build/"],
    ["src/a*b?.ts", "/src/a\\*b\\?.ts"],
    ["[draft].md", "/\\[draft].md"],
    ["back\\slash", "/back\\\\slash"],
    ["#todo", "/#todo"],
    ["!keep", "/!keep"],
    ["trailing  ", "/trailing\\ \\ "],
    ["inner space/", "/inner space/"],
  ])("matches %j and nothing else", (path, rule) => {
    expect(literalIgnoreRule(path)).toBe(rule);
  });

  test("has no rule for a name with a line break", () => {
    expect(literalIgnoreRule("two\nlines")).toBeNull();
    expect(literalIgnoreRule("carriage\rreturn")).toBeNull();
  });
});

describe("excludeFileText", () => {
  test("always leaves out Git, worktrees, .nido and Chats' own conversation folder", () => {
    const lines = excludeFileText([]).split("\n");
    for (const rule of alwaysLeftOut) expect(lines).toContain(rule);
    expect(lines).toContain("**/sources/conversations/nido-chats/");
  });

  test("adds what the repository ignores, and skips what an ignore file can't hold", () => {
    const lines = excludeFileText(["node_modules/", "debug.log", "odd\nname"]).split("\n");
    expect(lines).toContain("/node_modules/");
    expect(lines).toContain("/debug.log");
    expect(lines.some((line) => line.includes("odd"))).toBe(false);
  });
});

describe("checkpointFolderKey", () => {
  test("uses a Nest folder's item ID, wherever the folder is", () => {
    expect(checkpointFolderKey("/nest/app", "ITEM-1")).toBe("ITEM-1");
    expect(checkpointFolderKey("/nest/renamed", "ITEM-1")).toBe("ITEM-1");
  });

  test("hashes any other folder's path: the same path gives the same key, two paths differ", () => {
    const key = checkpointFolderKey("/work/app", undefined);
    expect(key).toMatch(/^path-[0-9a-f]{32}$/);
    expect(checkpointFolderKey("/work/app", undefined)).toBe(key);
    expect(checkpointFolderKey("/work/other", undefined)).not.toBe(key);
  });
});

import { describe, expect, it } from "bun:test";
import { appName, freeWord } from "./app-name.js";

describe("the name and word for an app", () => {
  it.each([
    ["claude-code", "Claude Code", "claude-code"],
    ["codex-mcp-client", "Codex", "codex"],
    ["My App", "My App", "my-app"],
    ["Café ☕ Notes", "Café ☕ Notes", "cafe-notes"],
    ["  Two\n\tlines  ", "Two lines", "two-lines"],
    ["Cl\u200bau\u202ede\u0007", "Claude", "claude"],
    ["日本語", "日本語", "unnamed-app"],
    ["", "Unnamed app", "unnamed-app"],
    ["\u200b\u3164\u2800\u0000", "Unnamed app", "unnamed-app"],
  ])("turns %j into %j and %j", (sent, name, word) => {
    expect(appName(sent)).toEqual({ name, word });
  });

  it("cuts a long name at 64 characters without splitting one", () => {
    expect(appName("🙂".repeat(100)).name).toBe("🙂".repeat(64));
    expect(appName("a".repeat(5000)).word).toBe("a".repeat(64));
  });

  it("numbers a word that other apps have", () => {
    expect(freeWord("chatgpt", ["claude"])).toBe("chatgpt");
    expect(freeWord("chatgpt", ["chatgpt", "chatgpt-2"])).toBe("chatgpt-3");
  });
});

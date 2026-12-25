import { describe, expect, it } from "vitest";
import { colorize } from "./colorize";
import { loadColorize } from "./colorize-loader";

describe("colorize", () => {
  it("keeps the code's lines and spaces, with no line after the last", async () => {
    const html = await colorize("const a = 1;\n  return a;", "ts");
    const shown = document.createElement("pre");
    shown.innerHTML = html ?? "";
    expect(shown.textContent).toBe("const a = 1;\n  return a;");
    expect(shown.querySelector("span[class^='mtk']")).not.toBeNull();
  });

  it("knows a language by its alias or file extension, and not one Monaco lacks", async () => {
    expect(await colorize("echo hi", "bash")).not.toBeNull();
    expect(await colorize("x = 1", "py")).not.toBeNull();
    expect(await colorize("x", "klingon")).toBeNull();
  });
});

describe("loadColorize", () => {
  it("gives every code block the same load", async () => {
    const first = loadColorize();
    expect(loadColorize()).toBe(first);
    expect((await first).colorize).toBe(colorize);
    expect(loadColorize()).toBe(first);
  });
});

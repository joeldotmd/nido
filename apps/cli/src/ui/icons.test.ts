import { describe, expect, test } from "bun:test";
import {
  detectUnicodeSupport,
  getCliIcons,
  iconColumn,
  iconColumnWidth,
  isCliIconMode,
  resolveCliIconMode,
} from "./icons.js";

describe("CLI icon modes", () => {
  test("auto selects unicode only when terminal support is detected", () => {
    expect(resolveCliIconMode("auto", true)).toBe("unicode");
    expect(resolveCliIconMode("auto", false)).toBe("ascii");
  });

  test("detects common unicode-capable and fallback terminals", () => {
    expect(detectUnicodeSupport("linux", { TERM: "xterm-256color" })).toBe(true);
    expect(detectUnicodeSupport("linux", { TERM: "linux" })).toBe(false);
    expect(detectUnicodeSupport("darwin", {})).toBe(true);
    expect(detectUnicodeSupport("win32", { WT_SESSION: "1" })).toBe(true);
    expect(detectUnicodeSupport("win32", {})).toBe(false);
  });

  test("explicit modes override terminal detection", () => {
    expect(resolveCliIconMode("unicode", false)).toBe("unicode");
    expect(resolveCliIconMode("ascii", true)).toBe("ascii");
    expect(resolveCliIconMode("none", true)).toBe("none");
  });

  test("unicode source resolves to real symbols rather than question marks", () => {
    const icons = getCliIcons("unicode");
    expect(icons.page.codePointAt(0)).toBe(0x1f4c4);
    expect(icons.directory.codePointAt(0)).toBe(0x1f4c1);
    expect(icons.file.codePointAt(0)).toBe(0x1f4ce);
    expect(icons.reference.codePointAt(0)).toBe(0x1f517);
    expect(icons.project.codePointAt(0)).toBe(0x1f4ca);
    expect(icons.page).not.toContain("?");
  });

  test("ascii and none provide deterministic portable fallbacks", () => {
    expect(getCliIcons("ascii")).toMatchObject({
      page: "[P]",
      project: "[PJ]",
      directory: "[D]",
      file: "[F]",
      reference: "[R]",
      warning: "[!]",
    });
    expect(Object.values(getCliIcons("none")).every((value) => value === "")).toBe(true);
  });

  test("pads ASCII icons in a column to the widest, and leaves Unicode icons as they are", () => {
    const ascii = getCliIcons("ascii");
    const width = iconColumnWidth([ascii.page, ascii.project]);
    expect(iconColumn(ascii.page, width)).toBe("[P]   ");
    expect(iconColumn(ascii.project, width)).toBe("[PJ]  ");
    const unicode = getCliIcons("unicode");
    expect(iconColumn(unicode.page, 4)).toBe(`${unicode.page}  `);
    expect(iconColumn("", 4)).toBe("");
  });

  test("validates accepted CLI modes", () => {
    expect(isCliIconMode("auto")).toBe(true);
    expect(isCliIconMode("unicode")).toBe(true);
    expect(isCliIconMode("ascii")).toBe(true);
    expect(isCliIconMode("none")).toBe(true);
    expect(isCliIconMode("emoji")).toBe(false);
  });
});

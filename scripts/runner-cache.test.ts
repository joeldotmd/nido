import { describe, expect, test } from "bun:test";
import { cacheRoot, logLine } from "./runner-cache.js";

describe("cacheRoot", () => {
  test("uses the runner user's cache folder on Linux", () => {
    expect(cacheRoot("linux", { HOME: "/home/runner" })).toBe("/home/runner/.cache/nido-ci");
  });

  test("follows XDG_CACHE_HOME on Linux when it's set", () => {
    expect(cacheRoot("linux", { HOME: "/home/runner", XDG_CACHE_HOME: "/data/cache" })).toBe(
      "/data/cache/nido-ci",
    );
  });

  test("uses Library/Caches on macOS", () => {
    expect(cacheRoot("darwin", { HOME: "/Users/runner" })).toBe(
      "/Users/runner/Library/Caches/nido-ci",
    );
  });

  test("uses LOCALAPPDATA on Windows", () => {
    expect(cacheRoot("win32", { LOCALAPPDATA: "C:\\Users\\runner\\AppData\\Local" })).toBe(
      "C:\\Users\\runner\\AppData\\Local\\nido-ci",
    );
  });

  test("refuses to guess when the variable is missing", () => {
    expect(() => cacheRoot("linux", {})).toThrow("HOME is unset");
    expect(() => cacheRoot("win32", { HOME: "/c/Users/runner" })).toThrow("LOCALAPPDATA is unset");
  });
});

describe("logLine", () => {
  test("prints a plain line as it is", () => {
    expect(logLine("The Bun cache bun-1 uses 0.69 GB of its 2.00 GB limit.")).toBe(
      "The Bun cache bun-1 uses 0.69 GB of its 2.00 GB limit.",
    );
  });

  test("turns a warning into a GitHub Actions warning, escaping what it must", () => {
    expect(logLine("Unable to remove bun-1: 100% busy\r\nretry", "warning")).toBe(
      "::warning::Unable to remove bun-1: 100%25 busy%0D%0Aretry",
    );
  });
});

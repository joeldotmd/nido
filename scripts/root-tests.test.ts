import { describe, expect, test } from "bun:test";
import { bunImage, otherBunImages, problem, readCounts } from "./root-tests.js";

const report = (totals: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test" ${totals} time="0.1">\n</testsuites>`;

describe("readCounts", () => {
  test("reads the totals of a Bun JUnit report", () => {
    expect(readCounts(report('tests="7" assertions="26" failures="1" skipped="2"'))).toEqual({
      tests: 7,
      failures: 1,
      skipped: 2,
    });
  });

  test("gives null for a missing or broken report", () => {
    expect(readCounts("")).toBeNull();
    expect(readCounts(report('tests="7" failures="0"'))).toBeNull();
  });
});

describe("problem", () => {
  test("passes when every root test ran and passed", () => {
    expect(problem({ tests: 3, failures: 0, skipped: 0 })).toBeNull();
  });

  test("fails a run with a skipped, failed or missing test", () => {
    expect(problem({ tests: 3, failures: 0, skipped: 1 })).toContain("skipped");
    expect(problem({ tests: 3, failures: 1, skipped: 0 })).toContain("failed");
    expect(problem({ tests: 0, failures: 0, skipped: 0 })).toBe("No root test ran.");
    expect(problem(null)).toBe("Podman or Bun wrote no test report.");
  });
});

describe("bunImage", () => {
  test("pins Bun's image to the version in packageManager", () => {
    expect(bunImage('{"packageManager": "bun@1.4.2"}')).toBe("docker.io/oven/bun:1.4.2");
  });

  test("gives null without an exact Bun version", () => {
    expect(bunImage("{}")).toBeNull();
    expect(bunImage('{"packageManager": "bun@latest"}')).toBeNull();
    expect(bunImage('{"packageManager": "pnpm@9.0.0"}')).toBeNull();
  });
});

describe("otherBunImages", () => {
  test("lists Bun's other versions, and nothing else", () => {
    const list = [
      "docker.io/oven/bun:1.4.1",
      "docker.io/oven/bun:1.4.2",
      "docker.io/library/alpine:latest",
      "docker.io/oven/bun:1.3.9",
      "",
    ].join("\n");
    expect(otherBunImages(list, "docker.io/oven/bun:1.4.2")).toEqual([
      "docker.io/oven/bun:1.4.1",
      "docker.io/oven/bun:1.3.9",
    ]);
    expect(otherBunImages("docker.io/oven/bun:1.4.2\n", "docker.io/oven/bun:1.4.2")).toEqual([]);
  });
});

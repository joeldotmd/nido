import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { bunImage, rootTestFiles } from "./root-tests.js";

test("every root test file exists", () => {
  for (const file of rootTestFiles) expect(existsSync(file)).toBe(true);
});

test("the list names exactly the test files with a test that only runs as root", () => {
  const files = spawnSync("git", ["ls-files", "-z", "*.test.ts"], { encoding: "utf8" })
    .stdout.split("\0")
    .filter((file) => file !== "" && existsSync(file));
  const rootOnly = files.filter((file) =>
    /\.skipIf\(process\.getuid\?\.\(\) !== 0\)/.test(readFileSync(file, "utf8")),
  );
  expect(rootOnly.sort()).toEqual([...rootTestFiles].sort());
});

test("package.json pins the Bun version the root tests' image uses", () => {
  expect(bunImage(readFileSync("package.json", "utf8"))).not.toBeNull();
});

import { expect, test } from "bun:test";
import { bunFailure } from "./adapter-install";

// The texts Bun 1.4.2 prints. The integration tests check them against the real `bun install`.
test("reads the failure's kind from what Bun printed", () => {
  expect(bunFailure("error: Integrity check failed for tarball: @sample-scope/a")).toEqual({
    kind: "integrity",
  });
  expect(bunFailure("error: ConnectionRefused downloading package manifest a")).toEqual({
    kind: "unreachable",
  });
  expect(bunFailure("error: DNSResolveFailed downloading package manifest a")).toEqual({
    kind: "unreachable",
  });
  expect(bunFailure('error: No version matching "9.9.9" found for specifier "a"')).toEqual({
    kind: "version-missing",
  });
});

// Bun names a full disk by its error code or its own error name; neither is pinned by a real run.
test("reads a full disk from Bun's error code, its error name, or the system's text", () => {
  for (const output of [
    "error: ENOSPC writing a",
    "error: NoSpaceLeft extracting tarball for a",
    "error: No space left on device",
  ]) {
    expect(bunFailure(output)).toEqual({ kind: "disk-full" });
  }
});

test("keeps Bun's last error line for any other failure", () => {
  const output = "bun install v1.4.2\nerror: first problem\nResolving\nerror: EACCES writing a\n";
  expect(bunFailure(output)).toEqual({ kind: "failed", detail: "EACCES writing a" });
  expect(bunFailure("Killed\n")).toEqual({ kind: "failed", detail: null });
});

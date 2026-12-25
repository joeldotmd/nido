import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import type { FileSystemEntry } from "../../filesystem/filesystem.js";
import { assertSafeHomePath } from "./path-safety.js";

function fakeStat(entries: Record<string, FileSystemEntry>) {
  return {
    async stat(path: string): Promise<FileSystemEntry | null> {
      return entries[path] ?? null;
    },
  };
}

describe("assertSafeHomePath shared path-chain regression", () => {
  test("blocks a symlink ancestor above a missing Home", async () => {
    const home = resolve("ancestor-root", "nido");
    const parent = resolve("ancestor-root");
    await expect(
      assertSafeHomePath(fakeStat({ [parent]: { kind: "symlink" } }), home, "nests/personal"),
    ).rejects.toThrow(`Nido Home path traverses symlink ancestor: "${parent}"`);
  });

  test("does not reject a trusted parent because a higher OS ancestor is a symlink", async () => {
    const home = resolve("system-alias", "trusted-base", "nido");
    const parent = resolve("system-alias", "trusted-base");
    const higherAncestor = resolve("system-alias");
    await expect(
      assertSafeHomePath(
        fakeStat({
          [parent]: { kind: "directory" },
          [higherAncestor]: { kind: "symlink" },
        }),
        home,
        "nests/personal",
      ),
    ).resolves.toBeUndefined();
  });

  test("preserves the existing Home-root symlink error", async () => {
    const home = resolve("home-root");
    await expect(
      assertSafeHomePath(fakeStat({ [home]: { kind: "symlink" } }), home, "nests/personal"),
    ).rejects.toThrow(`Nido Home path is a symlink: "${home}"`);
  });

  test("preserves the existing internal symlink traversal error", async () => {
    const home = resolve("home-root");
    const nests = join(home, "nests");
    await expect(
      assertSafeHomePath(
        fakeStat({
          [home]: { kind: "directory" },
          [nests]: { kind: "symlink" },
        }),
        home,
        "nests/personal",
      ),
    ).rejects.toThrow('Path traverses symlink inside Nido Home: "nests/personal"');
  });

  test("preserves the existing non-directory ancestor error", async () => {
    const home = resolve("home-root");
    const nests = join(home, "nests");
    await expect(
      assertSafeHomePath(
        fakeStat({
          [home]: { kind: "directory" },
          [nests]: { kind: "file" },
        }),
        home,
        "nests/personal",
      ),
    ).rejects.toThrow('Path ancestor is not a directory inside Nido Home: "nests/personal"');
  });

  test("allows a safe missing descendant", async () => {
    const home = resolve("home-root");
    await expect(
      assertSafeHomePath(fakeStat({ [home]: { kind: "directory" } }), home, "nests/personal"),
    ).resolves.toBeUndefined();
  });
});

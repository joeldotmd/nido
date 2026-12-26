import { describe, expect, test } from "bun:test";
import type { FileSystemDetails } from "./filesystem.js";
import { fileLockPath } from "./file-lock.js";
import { replaceFileText, type ReplaceFileSystem } from "./replace-file.js";

const TARGET = "/nest/page.md";
const LOCK = fileLockPath(TARGET);
const encoder = new TextEncoder();

/** An in-memory file system holding TARGET, logging every step a replace takes. */
function fakeFileSystem(details: Partial<FileSystemDetails> = {}) {
  const files = new Map<string, Uint8Array>([[TARGET, encoder.encode("old\n")]]);
  const steps: string[] = [];
  // "owner": refuses to give the file away, but sets a group (owner -1 leaves the owner as it is).
  let refuseChown: "owner" | "all" | false = false;
  let refuseRename = false;
  const fs: ReplaceFileSystem = {
    async describe(path) {
      if (!files.has(path)) return null;
      return { kind: "file", mode: 0o100640, owner: 1001, group: 1002, ...details };
    },
    async readBytes(path) {
      const bytes = files.get(path);
      if (!bytes) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return bytes;
    },
    async writeText(path, content) {
      steps.push("write");
      files.set(path, encoder.encode(content));
    },
    async writeTextExclusive(path, content, mode) {
      steps.push(path === LOCK ? "lock" : `write ${mode?.toString(8)}`);
      files.set(path, encoder.encode(content));
    },
    async chown(_path, owner, group) {
      steps.push(`chown ${owner}:${group}`);
      if (refuseChown === "all" || (refuseChown === "owner" && owner !== -1)) {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      }
    },
    async chmod(path, mode) {
      steps.push(
        path === TARGET ? `chmod target ${mode.toString(8)}` : `chmod ${mode.toString(8)}`,
      );
    },
    async syncFile() {
      steps.push("sync");
    },
    async rename(from, to) {
      steps.push("rename");
      if (refuseRename) throw Object.assign(new Error("EIO"), { code: "EIO" });
      files.set(to, files.get(from) ?? new Uint8Array());
      files.delete(from);
    },
    async remove(path) {
      steps.push(path === LOCK ? "unlock" : "remove");
      files.delete(path);
    },
  };
  return {
    fs,
    files,
    steps,
    refuseChown: (which: "owner" | "all" = "all") => void (refuseChown = which),
    refuseRename: () => void (refuseRename = true),
    text: (path = TARGET) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(files.get(path)),
  };
}

describe("replaceFileText", () => {
  test("creates the temp file private, gives it the old owner and group, flushes it, then the old mode", async () => {
    const { fs, files, steps, text } = fakeFileSystem();

    await replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n"));

    expect(steps).toEqual([
      "write 600",
      "chown 1001:1002",
      "sync",
      "chmod 640",
      "lock",
      "rename",
      "unlock",
    ]);
    expect([...files.keys()]).toEqual([TARGET]);
    expect(text()).toBe("new\n");
  });

  test("still saves, as the account's own with the old group, when the owner can't be given back", async () => {
    // Set-user and set-group bits don't stay on a file that isn't the old owner's any more.
    const { fs, steps, refuseChown, text } = fakeFileSystem({ mode: 0o106750 });
    refuseChown("owner");

    await replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n"));

    expect(steps).toEqual([
      "write 600",
      "chown 1001:1002",
      "chown -1:1002",
      "sync",
      "chmod 750",
      "lock",
      "rename",
      "unlock",
    ]);
    expect(text()).toBe("new\n");
  });

  test("gives this account's group no more than every other account, when the group can't be kept", async () => {
    for (const [mode, kept] of [
      [0o100640, "600"],
      [0o100664, "644"],
      [0o100644, "644"],
      [0o104755, "755"],
    ] as const) {
      const { fs, steps, refuseChown, text } = fakeFileSystem({ mode });
      refuseChown("all");

      await replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n"));

      expect(steps).toEqual([
        "write 600",
        "chown 1001:1002",
        "chown -1:1002",
        "sync",
        `chmod ${kept}`,
        "lock",
        "rename",
        "unlock",
      ]);
      expect(text()).toBe("new\n");
    }
  });

  test("keeps a BOM the file started with", async () => {
    const { fs, files, text } = fakeFileSystem();
    const read = encoder.encode("\uFEFFold\n");
    files.set(TARGET, read);

    await replaceFileText(fs, TARGET, "new\n", read);

    expect(text()).toBe("\uFEFFnew\n");
  });

  test("refuses anything but a regular file, writing nothing", async () => {
    const { fs, steps } = fakeFileSystem({ kind: "directory" });

    await expect(
      replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n")),
    ).rejects.toMatchObject({
      code: "not-a-file",
    });
    expect(steps).toEqual([]);
  });

  test("leaves the file alone when it no longer holds what was read", async () => {
    const { fs, files, steps, text } = fakeFileSystem();

    await expect(
      replaceFileText(fs, TARGET, "new\n", encoder.encode("older\n")),
    ).rejects.toMatchObject({ name: "ReplaceFileError", code: "changed" });
    expect(steps).toEqual([
      "write 600",
      "chown 1001:1002",
      "sync",
      "chmod 640",
      "lock",
      "remove",
      "unlock",
    ]);
    expect([...files.keys()]).toEqual([TARGET]);
    expect(text()).toBe("old\n");
  });

  test("a file that's gone is reported as changed", async () => {
    const { fs, files } = fakeFileSystem();
    files.delete(TARGET);

    await expect(
      replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n")),
    ).rejects.toMatchObject({
      code: "changed",
    });
  });

  test("refuses a read-only file, writing nothing", async () => {
    const { fs, steps, text } = fakeFileSystem({ mode: 0o100444 });

    await expect(
      replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n")),
    ).rejects.toMatchObject({
      code: "read-only",
    });
    expect(steps).toEqual([]);
    expect(text()).toBe("old\n");
  });

  test("writes a read-only file anyway when asked, and it stays read-only", async () => {
    const { fs, steps, text } = fakeFileSystem({ mode: 0o100444 });

    await replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n"), {
      writeAnyway: true,
      platform: "linux",
    });

    expect(steps).toEqual([
      "write 600",
      "chown 1001:1002",
      "sync",
      "chmod 444",
      "lock",
      "rename",
      "unlock",
    ]);
    expect(text()).toBe("new\n");
  });

  test("on Windows, writing anyway lifts the read-only mark just before the swap", async () => {
    const { fs, steps } = fakeFileSystem({ mode: 0o100444 });

    await replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n"), {
      writeAnyway: true,
      platform: "win32",
    });

    expect(steps).toEqual([
      "write 600",
      "chown 1001:1002",
      "sync",
      "chmod 444",
      "lock",
      "chmod target 644",
      "rename",
      "unlock",
    ]);
  });

  test("on Windows, puts the read-only mark back when the swap fails", async () => {
    const { fs, steps, refuseRename, text } = fakeFileSystem({ mode: 0o100444 });
    refuseRename();

    await expect(
      replaceFileText(fs, TARGET, "new\n", encoder.encode("old\n"), {
        writeAnyway: true,
        platform: "win32",
      }),
    ).rejects.toMatchObject({ code: "EIO" });
    expect(steps.slice(-5)).toEqual([
      "chmod target 644",
      "rename",
      "remove",
      "chmod target 444",
      "unlock",
    ]);
    expect(text()).toBe("old\n");
  });
});

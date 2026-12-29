import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { GitCommandError } from "../git/git-errors.js";
import {
  systemAccountName,
  VersioningError,
  versioningErrorText,
  versioningFailure,
} from "./versioning-errors.js";

const storage = join("/", "home", "sample", ".nido", "versioning");
const elsewhere = join("/", "media", "usb");

const failure = (error: unknown) => versioningFailure(error, storage, "sample");
const git = (stderr: string, exitCode: number | "timeout" | "spawn" = 128) =>
  new GitCommandError("update-index", exitCode, stderr, 600_000);

function fileError(code: string, extra: Record<string, string> = {}): Error {
  return Object.assign(new Error(`${code}: failed`), { code, ...extra });
}

describe("versioningFailure", () => {
  test.each([
    ["error: unable to write file: No space left on device\n", "storage-full"],
    ["fatal: Unable to create 'x/index.lock': Read-only file system\n", "read-only"],
    [
      "error: insufficient permission for adding an object to repository database\n",
      "write-denied",
    ],
    ["error: could not open 'objects/pack' for reading: Permission denied\n", "read-denied"],
    [
      "error: unable to open loose object 1f: Permission denied\nfatal: not a tree object\n",
      "read-denied",
    ],
    ["fatal: bad object\n", "git-failed"],
  ])("tells from Git's text %p that it's %s", (stderr, code) => {
    const error = failure(git(stderr));
    expect(error).toBeInstanceOf(VersioningError);
    expect(error).toMatchObject({ code, message: code, path: storage });
    expect(error).toHaveProperty("detail", `git update-index failed (128)\n${stderr}`);
  });

  test("tells a Git that ran out of time from one that didn't start", () => {
    expect(failure(git("", "timeout"))).toMatchObject({ code: "git-timeout" });
    expect(failure(git("ENOENT", "spawn"))).toMatchObject({ code: "git-failed" });
  });

  test.each([
    ["ENOSPC", "storage-full"],
    ["EDQUOT", "storage-full"],
    ["EROFS", "read-only"],
    ["EACCES", "write-denied"],
    ["EPERM", "write-denied"],
  ])("turns the file error %s into %s", (code, expected) => {
    expect(failure(fileError(code))).toMatchObject({ code: expected, path: storage });
  });

  test("tells reading from writing, and names a folder outside the storage", () => {
    const list = fileError("EACCES", { syscall: "scandir", path: join(storage, "nests") });
    expect(failure(list)).toMatchObject({ code: "read-denied", path: storage });
    const open = fileError("EACCES", { syscall: "open", path: join(elsewhere, "device.json") });
    expect(failure(open)).toMatchObject({ code: "write-denied", path: elsewhere });
  });

  test("returns any other error unchanged", () => {
    const own = new VersioningError("history-damaged");
    for (const error of [new Error("something else"), fileError("ENOENT"), own]) {
      expect(failure(error)).toBe(error);
    }
  });
});

describe("versioningErrorText", () => {
  test("names the Nest, the folder and the account that can't write there", () => {
    const error = new VersioningError("write-denied", { path: "/path", account: "sample" });
    expect(versioningErrorText(error, "Personal")).toBe(
      'Unable to save new versions of files in "Personal". Nido can\'t write to `/path`. You can fix this by giving `sample` access to that folder.',
    );
  });

  test("has no text without an account, or for another code", () => {
    const nameless = new VersioningError("write-denied", { path: "/path" });
    expect(versioningErrorText(nameless, "Personal")).toBeNull();
    for (const code of ["read-denied", "wrong-owner"] as const) {
      const other = new VersioningError(code, { path: "/path", account: "sample" });
      expect(versioningErrorText(other, "Personal")).toBeNull();
    }
  });
});

test("finds the name of this process's system account", () => {
  const name = systemAccountName();
  expect(name === null || name.length > 0).toBe(true);
});

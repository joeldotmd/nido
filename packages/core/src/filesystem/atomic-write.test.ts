import { describe, expect, test } from "bun:test";
import { writeTextAtomic, type AtomicWriteFileSystem } from "./atomic-write.js";

const TARGET = "C:\\home\\page.md";

/** An in-memory file system whose first `refusals` renames fail with `code`. */
function fakeFileSystem(refusals: number, code = "EPERM") {
  const files = new Map([[TARGET, "old"]]);
  let renames = 0;
  const fs: AtomicWriteFileSystem = {
    async writeText(path, content) {
      files.set(path, content);
    },
    async rename(from, to) {
      renames += 1;
      if (renames <= refusals) throw Object.assign(new Error(code), { code });
      files.set(to, files.get(from) ?? "");
      files.delete(from);
    },
    async remove(path) {
      files.delete(path);
    },
  };
  return { fs, files, renames: () => renames };
}

function recordedWaits() {
  const waits: number[] = [];
  return { waits, wait: async (ms: number) => void waits.push(ms) };
}

describe("writeTextAtomic", () => {
  test("on Windows, retries a rename refused while the file is in use", async () => {
    for (const code of ["EPERM", "EBUSY", "EACCES"]) {
      const { fs, files } = fakeFileSystem(2, code);
      const { waits, wait } = recordedWaits();
      let checks = 0;
      const beforeRename = async () => void (checks += 1);

      await writeTextAtomic(fs, TARGET, "new", { platform: "win32", wait, beforeRename });

      expect([...files]).toEqual([[TARGET, "new"]]);
      expect(waits).toEqual([10, 20]);
      // The check runs again before every attempt, so a retry can't replace a changed file.
      expect(checks).toBe(3);
    }
  });

  test("on Windows, gives up after 7 retries with the system's error, leaving no temp file", async () => {
    const { fs, files, renames } = fakeFileSystem(Infinity);
    const { waits, wait } = recordedWaits();

    const write = writeTextAtomic(fs, TARGET, "new", { platform: "win32", wait });

    await expect(write).rejects.toMatchObject({ code: "EPERM" });
    expect(renames()).toBe(8);
    expect(waits).toEqual([10, 20, 40, 80, 160, 320, 640]);
    expect([...files]).toEqual([[TARGET, "old"]]);
  });

  test("prepares the temp file once, before the first rename, even when the rename is retried", async () => {
    const { fs, files } = fakeFileSystem(2);
    const { wait } = recordedWaits();
    const prepared: string[] = [];
    const prepareTemp = async (tempPath: string) => {
      expect(files.get(TARGET)).toBe("old");
      prepared.push(tempPath);
    };

    await writeTextAtomic(fs, TARGET, "new", { platform: "win32", wait, prepareTemp });

    expect(prepared).toHaveLength(1);
    expect(prepared[0]).toMatch(/^C:\\home\\page\.md\.nido-[0-9a-f-]{36}\.tmp$/u);
    expect([...files]).toEqual([[TARGET, "new"]]);
  });

  test("a temp file that can't be prepared is removed, and the file is left as it was", async () => {
    const { fs, files } = fakeFileSystem(0);
    const prepareTemp = async () => {
      throw new Error("no");
    };

    await expect(writeTextAtomic(fs, TARGET, "new", { prepareTemp })).rejects.toThrow("no");
    expect([...files]).toEqual([[TARGET, "old"]]);
  });

  test("refuses a temp mode when the file system can't create a file with one", async () => {
    const { fs, files, renames } = fakeFileSystem(0);

    await expect(writeTextAtomic(fs, TARGET, "new", { tempMode: 0o600 })).rejects.toThrow(
      "The file system can't create a file with a mode",
    );
    expect(renames()).toBe(0);
    expect([...files]).toEqual([[TARGET, "old"]]);
  });

  test("stops retrying when the file changed in the meantime", async () => {
    const { fs, files, renames } = fakeFileSystem(Infinity);
    let checks = 0;
    const beforeRename = async () => {
      checks += 1;
      if (checks === 2) throw new Error("changed");
    };

    const write = writeTextAtomic(fs, TARGET, "new", {
      platform: "win32",
      wait: async () => undefined,
      beforeRename,
    });

    await expect(write).rejects.toThrow("changed");
    expect(renames()).toBe(1);
    expect([...files]).toEqual([[TARGET, "old"]]);
  });

  test("throws at once on other systems, and for other errors on Windows", async () => {
    for (const [platform, code] of [
      ["linux", "EPERM"],
      ["darwin", "EBUSY"],
      ["win32", "ENOSPC"],
    ] as const) {
      const { fs, files, renames } = fakeFileSystem(1, code);
      const { waits, wait } = recordedWaits();

      const write = writeTextAtomic(fs, TARGET, "new", { platform, wait });

      await expect(write).rejects.toMatchObject({ code });
      expect(renames()).toBe(1);
      expect(waits).toEqual([]);
      expect([...files]).toEqual([[TARGET, "old"]]);
    }
  });
});

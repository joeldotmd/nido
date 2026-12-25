import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  chown,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "./filesystem.js";
import { replaceFileText } from "./replace-file.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-replace-file-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function file(name: string, content: string | Uint8Array) {
  const path = join(dir, name);
  await writeFile(path, content);
  return { path, read: new Uint8Array(await readFile(path)) };
}

describe("replacing a file's text", () => {
  test("keeps a BOM, and leaves no temp file", async () => {
    const { path, read } = await file("bom.md", "﻿old\r\n");

    await replaceFileText(nodeFileSystem, path, "new\r\n", read);

    expect(await readFile(path, "utf8")).toBe("﻿new\r\n");
    expect(await readdir(dir)).toEqual(["bom.md"]);
  });

  test.skipIf(process.platform === "win32")("keeps the mode", async () => {
    const { path, read } = await file("private.md", "old\n");
    await chmod(path, 0o640);

    await replaceFileText(nodeFileSystem, path, "new\n", read);

    expect((await stat(path)).mode & 0o7777).toBe(0o640);
  });

  test.skipIf(process.platform === "win32")(
    "keeps the temp file private until it gets the file's mode",
    async () => {
      const { path, read } = await file("private.md", "old\n");
      await chmod(path, 0o644);
      let tempMode = -1;
      const fs = {
        ...nodeFileSystem,
        async syncFile(tempPath: string) {
          tempMode = (await stat(tempPath)).mode & 0o777;
          await nodeFileSystem.syncFile(tempPath);
        },
      };

      await replaceFileText(fs, path, "new\n", read);

      expect(tempMode & 0o077).toBe(0);
      expect((await stat(path)).mode & 0o777).toBe(0o644);
    },
  );

  test("rewrites a file whose name leaves no room for the temp name's ending", async () => {
    const { path, read } = await file(`${"a".repeat(240)}.md`, "old\n");

    await replaceFileText(nodeFileSystem, path, "new\n", read);

    expect(await readFile(path, "utf8")).toBe("new\n");
    expect(await readdir(dir)).toEqual([`${"a".repeat(240)}.md`]);
  });

  // Giving a file to another account takes root.
  test.skipIf(process.getuid?.() !== 0)("keeps the owner and group", async () => {
    const { path, read } = await file("shared.md", "old\n");
    await chown(path, 1234, 5678);

    await replaceFileText(nodeFileSystem, path, "new\n", read);

    const after = await stat(path);
    expect([after.uid, after.gid]).toEqual([1234, 5678]);
    expect(await readFile(path, "utf8")).toBe("new\n");
  });

  test("refuses a folder or a symlink, leaving both alone", async () => {
    const { path: target, read } = await file("target.md", "old\n");
    await mkdir(join(dir, "folder"));
    await expect(
      replaceFileText(nodeFileSystem, join(dir, "folder"), "new\n", read),
    ).rejects.toMatchObject({ code: "not-a-file" });
    if (process.platform !== "win32") {
      await symlink(target, join(dir, "link.md"));
      await expect(
        replaceFileText(nodeFileSystem, join(dir, "link.md"), "new\n", read),
      ).rejects.toMatchObject({ code: "not-a-file" });
    }
    expect(await readFile(target, "utf8")).toBe("old\n");
  });

  test("refuses with changed when the file changes before the swap, leaving no temp file", async () => {
    const { path, read } = await file("busy.md", "old\n");
    const fs = {
      ...nodeFileSystem,
      async syncFile(tempPath: string) {
        await nodeFileSystem.syncFile(tempPath);
        await writeFile(path, "someone else's\n");
      },
    };

    await expect(replaceFileText(fs, path, "new\n", read)).rejects.toMatchObject({
      code: "changed",
    });
    expect(await readFile(path, "utf8")).toBe("someone else's\n");
    expect(await readdir(dir)).toEqual(["busy.md"]);
  });

  test("refuses a read-only file, also when the account could write it", async () => {
    const { path, read } = await file("read-only.md", "old\n");
    await chmod(path, 0o444);
    // As root, the system would let Nido write the file. Only the mode says no.
    const fs = { ...nodeFileSystem, isWritable: async () => true };

    await expect(replaceFileText(fs, path, "new\n", read)).rejects.toMatchObject({
      code: "read-only",
    });
    expect(await readFile(path, "utf8")).toBe("old\n");
    expect(await readdir(dir)).toEqual(["read-only.md"]);
  });

  test("writes a read-only file anyway when asked, and it stays read-only", async () => {
    const { path, read } = await file("read-only.md", "old\n");
    await chmod(path, 0o444);

    await replaceFileText(nodeFileSystem, path, "new\n", read, { writeAnyway: true });

    expect(await readFile(path, "utf8")).toBe("new\n");
    expect((await stat(path)).mode & 0o222).toBe(0);
    expect(await readdir(dir)).toEqual(["read-only.md"]);
  });
});

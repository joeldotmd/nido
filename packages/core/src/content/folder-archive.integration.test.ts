import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { inflateRawSync } from "node:zlib";
import { openFolderArchive } from "./folder-archive.js";
import { ContentReadError } from "./read.js";
import { ContentInspectError } from "./types.js";

let dir = "";
let nest = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-folder-archive-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, "photos/2026/empty"), { recursive: true });
  await mkdir(join(nest, "photos/.git"), { recursive: true });
  await mkdir(join(nest, "photos/.nido"), { recursive: true });
  await writeFile(join(nest, "photos/notes.md"), "# Notes\n".repeat(50));
  await writeFile(join(nest, "photos/2026/beach.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]));
  await writeFile(join(nest, "photos/.hidden"), "dotfile");
  await writeFile(join(nest, "photos/.git/HEAD"), "ref: refs/heads/main\n");
  await writeFile(join(nest, "photos/.nido/nest.json"), "{}");
  await writeFile(
    join(nest, "photos/notes.md.nido-0190a5f2-1b2c-7d3e-8f40-123456789abc.tmp"),
    "half written",
  );
  await writeFile(join(dir, "outside.txt"), "outside the Nest");
  await symlink(join(dir, "outside.txt"), join(nest, "photos/link.txt"));
  await symlink(join(nest, "photos"), join(nest, "photos-link"));
  await writeFile(join(nest, "readme.md"), "# Readme\n");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Reads a zip's entries from its central directory: name to bytes, `null` for a folder. */
function readZip(zip: Buffer): Map<string, Buffer | null> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer | null>();
  for (let index = 0; index < count; index += 1) {
    const method = zip.readUInt16LE(at + 10);
    const compressedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const localAt = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const dataAt = localAt + 30 + zip.readUInt16LE(localAt + 26) + zip.readUInt16LE(localAt + 28);
    const data = zip.subarray(dataAt, dataAt + compressedSize);
    entries.set(
      name,
      name.endsWith("/") ? null : method === 8 ? inflateRawSync(data) : Buffer.from(data),
    );
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

describe("downloading a folder as a zip", () => {
  test("holds the folder under its own name, with its files, subfolders and empty folders", async () => {
    const archive = await openFolderArchive(nest, "photos");
    expect(archive.name).toBe("photos.zip");
    expect(archive.files).toBe(3);
    const entries = readZip(await buffer(archive.stream));
    expect([...entries.keys()]).toEqual([
      "photos/",
      "photos/.hidden",
      "photos/2026/",
      "photos/2026/beach.png",
      "photos/2026/empty/",
      "photos/notes.md",
    ]);
    expect(entries.get("photos/notes.md")?.toString()).toBe("# Notes\n".repeat(50));
    expect([...(entries.get("photos/2026/beach.png") ?? [])]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 1, 2,
    ]);
    expect(entries.get("photos/.hidden")?.toString()).toBe("dotfile");
  });

  test("leaves out `.git`, `.nido`, Nido's temp files and symlinks", async () => {
    const names = [
      ...readZip(await buffer((await openFolderArchive(nest, "photos")).stream)).keys(),
    ];
    for (const name of names) {
      expect(name).not.toMatch(/\.git|\.nido|link\.txt/u);
    }
  });

  test("zips the Nest's top level under the Nest folder's name", async () => {
    const archive = await openFolderArchive(nest, ".");
    expect(archive.name).toBe("nest.zip");
    const names = [...readZip(await buffer(archive.stream)).keys()];
    expect(names).toContain("nest/readme.md");
    expect(names).toContain("nest/photos/notes.md");
    expect(names).not.toContain("nest/photos-link/");
  });

  test("refuses a file, a missing path, a symlink, a path outside the Nest and a `.git`", async () => {
    const failure = (path: string) =>
      openFolderArchive(nest, path).catch((error: unknown) => error);
    expect(await failure("readme.md")).toBeInstanceOf(ContentReadError);
    expect(await failure("photos/.git")).toBeInstanceOf(ContentReadError);
    expect(await failure("missing")).toMatchObject({ code: "not-found" });
    expect(await failure("photos-link")).toMatchObject({ code: "outside-root" });
    const outside = await failure("../");
    expect(outside).toBeInstanceOf(ContentInspectError);
    expect(outside).toMatchObject({ code: "outside-root" });
  });

  // Windows can't hold a `\\` or a `:` in a name, so these names never reach a zip there.
  const onlyOffWindows = test.skipIf(platform() === "win32");

  onlyOffWindows(
    "stores a name with `\\` in it with `_` instead, its content untouched",
    async () => {
      await mkdir(join(nest, "odd/x\\y"), { recursive: true });
      await writeFile(join(nest, "odd/x\\y/inner.txt"), "inner");
      await writeFile(join(nest, "odd/back\\slash.txt"), "renamed");
      // Taken already, so the renamed one gets the Keep both numbering; this one keeps its name.
      await writeFile(join(nest, "odd/back_slash.txt"), "kept");
      const entries = readZip(await buffer((await openFolderArchive(nest, "odd")).stream));
      expect([...entries.keys()]).toEqual([
        "odd/",
        "odd/back_slash (2).txt",
        "odd/back_slash.txt",
        "odd/x_y/",
        "odd/x_y/inner.txt",
      ]);
      expect(entries.get("odd/back_slash (2).txt")?.toString()).toBe("renamed");
      expect(entries.get("odd/back_slash.txt")?.toString()).toBe("kept");
      expect(entries.get("odd/x_y/inner.txt")?.toString()).toBe("inner");
    },
  );

  onlyOffWindows("renames the zipped folder's own name too, and the zip after it", async () => {
    await mkdir(join(nest, "a\\b/docs"), { recursive: true });
    await writeFile(join(nest, "a\\b/docs/x.txt"), "text");
    await mkdir(join(nest, "C:drive"), { recursive: true });
    await writeFile(join(nest, "C:drive/y.txt"), "y");

    const slashed = await openFolderArchive(nest, "a\\b");
    expect(slashed.name).toBe("a_b.zip");
    expect([...readZip(await buffer(slashed.stream)).keys()]).toEqual([
      "a_b/",
      "a_b/docs/",
      "a_b/docs/x.txt",
    ]);
    const inside = await openFolderArchive(nest, "a\\b/docs");
    expect([...readZip(await buffer(inside.stream)).keys()]).toEqual(["docs/", "docs/x.txt"]);
    const drive = await openFolderArchive(nest, "C:drive");
    expect(drive.name).toBe("C_drive.zip");
    expect([...readZip(await buffer(drive.stream)).keys()]).toEqual(["C_drive/", "C_drive/y.txt"]);
  });

  // Lists the process's open files, which only Linux does this way.
  test.skipIf(platform() !== "linux")(
    "closes the file it's reading when a zip is cancelled",
    async () => {
      await mkdir(join(nest, "big"));
      const big = join(nest, "big/one.png");
      await writeFile(big, randomBytes(8 * 1024 * 1024));
      const openOnBig = async () => {
        const targets = await Promise.all(
          (await readdir("/proc/self/fd")).map((fd) =>
            readlink(`/proc/self/fd/${fd}`).catch(() => ""),
          ),
        );
        return targets.filter((target) => target === big).length;
      };
      for (let cancel = 0; cancel < 3; cancel += 1) {
        const { stream } = await openFolderArchive(nest, "big");
        // Past the zip's first bytes, so the file is open and partway read.
        await new Promise<void>((resolve) => {
          let read = 0;
          stream.on("data", (chunk: Buffer) => {
            read += chunk.length;
            if (read > 1024 * 1024) {
              stream.pause();
              resolve();
            }
          });
        });
        stream.destroy();
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(await openOnBig()).toBe(0);
    },
  );
});

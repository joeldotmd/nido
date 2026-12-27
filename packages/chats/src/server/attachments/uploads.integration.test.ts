import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AttachmentSchema } from "../../contract";
import { Uploads } from "./uploads";

let folder: string;
let uploads: Uploads;

beforeEach(async () => {
  folder = path.join(await mkdtemp(path.join(tmpdir(), "nido-uploads-")), "uploads");
  uploads = new Uploads(folder);
});

afterEach(async () => {
  uploads.close();
  await rm(path.dirname(folder), { recursive: true, force: true });
});

async function* pieces(...parts: Uint8Array[]) {
  yield* parts;
}

const add = (name: string, bytes: Uint8Array) =>
  uploads.add(name, { bytes: pieces(bytes), length: bytes.length });

async function makeOld(name: string, hours: number) {
  const then = new Date(Date.now() - hours * 60 * 60 * 1000);
  await utimes(path.join(folder, name), then, then);
}

describe("uploads", () => {
  test("keeps two files with one name apart, private to this user", async () => {
    const first = await add("notes.txt", Buffer.from("one"));
    const second = await add("notes.txt", Buffer.from("two"));
    expect(AttachmentSchema.parse(first)).toEqual({
      id: first.id,
      name: "notes.txt",
      kind: "file",
      size: 3,
    });
    expect(await readFile(path.join(folder, first.id, "file"), "utf8")).toBe("one");
    expect(await readFile(path.join(folder, second.id, "file"), "utf8")).toBe("two");
    if (process.platform !== "win32") {
      expect((await stat(path.join(folder, first.id))).mode & 0o777).toBe(0o700);
      expect((await stat(path.join(folder, first.id, "file"))).mode & 0o777).toBe(0o600);
    }
  });

  test("reads the kind from bytes that arrive one at a time", async () => {
    const png = Buffer.from("\x89PNG\r\n\x1a\nrest", "latin1");
    const bytes = pieces(...Array.from(png, (byte) => Uint8Array.of(byte)));
    expect((await uploads.add("a.txt", { bytes, length: png.length })).kind).toBe("png");
  });

  test.each([
    ["stops early", "abc", 4],
    ["goes on too long", "abcde", 4],
  ])("leaves nothing of a file that %s", async (_what, text, length) => {
    const added = uploads.add("a.txt", { bytes: pieces(Buffer.from(text)), length });
    await expect(added).rejects.toMatchObject({ code: "invalid-request" });
    expect(await readdir(folder)).toEqual([]);
  });

  test("removes uploads after a day, and unfinished ones at the next start", async () => {
    const old = await add("old.txt", Buffer.from("old"));
    const kept = await add("kept.txt", Buffer.from("kept"));
    await makeOld(old.id, 25);
    await makeOld(kept.id, 23);
    await mkdir(path.join(folder, ".part-left"));
    await writeFile(path.join(folder, ".part-left", "file"), "half");

    await new Uploads(folder).removeOld();
    expect((await readdir(folder)).sort()).toEqual([".part-left", kept.id].sort());

    const next = new Uploads(folder);
    await next.start();
    next.close();
    expect(await readdir(folder)).toEqual([kept.id]);
    expect(await readFile(path.join(folder, kept.id, "file"), "utf8")).toBe("kept");
  });
});

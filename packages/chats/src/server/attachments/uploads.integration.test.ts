import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AttachmentSchema, ChatsLimits } from "../../contract";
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

  test("saves picture dimensions unless the width is zero or exceeds the limit", async () => {
    const png = (width: string) =>
      Buffer.from(`89504e470d0a1a0a0000000d49484452${width}000001e0`, "hex");
    const good = await add("photo.png", png("00000280"));
    expect(good.dimensions).toEqual({ width: 640, height: 480 });
    expect(await uploads.find([good.id])).toEqual([good]);
    expect(await add("empty.png", png("00000000"))).not.toHaveProperty("dimensions");
    expect(await add("huge.png", png("ffffffff"))).not.toHaveProperty("dimensions");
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

  test("keeps old uploads until it can read waiting messages", async () => {
    const old = await add("old.txt", Buffer.from("old"));
    await makeOld(old.id, 25);
    let readable = false;
    const next = new Uploads(folder, undefined, async () => {
      if (!readable) throw new Error("Unable to read the queue.");
      return new Set();
    });
    await next.removeOld();
    expect(await readdir(folder)).toEqual([old.id]);
    readable = true;
    await next.removeOld();
    expect(await readdir(folder)).toEqual([]);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "removes the rest when one can't be removed, and says so",
    async () => {
      const old = await add("old.txt", Buffer.from("old"));
      await makeOld(old.id, 25);
      const stuck = path.join(folder, ".part-stuck");
      await mkdir(stuck);
      await writeFile(path.join(stuck, "file"), "half");
      await chmod(stuck, 0o500);
      const logged: unknown[] = [];
      const next = new Uploads(folder, (event) => logged.push(event));
      try {
        await next.start();
        expect(await readdir(folder)).toEqual([".part-stuck"]);
        expect(logged).toEqual([{ event: "chats.uploads.not_removed", count: 1 }]);
      } finally {
        next.close();
        await chmod(stuck, 0o700);
      }
    },
  );

  test("refuses a file once too much waits, also after a restart, until some is gone", async () => {
    const old = await add("old.txt", Buffer.from("old"));
    // Use a sparse file to leave just 5 bytes available for concurrent uploads.
    await truncate(path.join(folder, old.id, "file"), ChatsLimits.attachmentsWaitingBytes - 5);
    const next = new Uploads(folder);
    try {
      await next.start();
      const send = (text: string) =>
        next.add("a.txt", { bytes: pieces(Buffer.from(text)), length: text.length });
      const both = await Promise.allSettled([send("four"), send("four")]);
      expect(both.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
      await expect(send("no")).rejects.toMatchObject({ code: "uploads-full" });
      expect((await readdir(folder)).length).toBe(2);
      await makeOld(old.id, 25);
      await next.removeOld();
      expect((await send("yes")).size).toBe(3);
    } finally {
      next.close();
    }
  });

  test("a file that doesn't arrive whole takes no room", async () => {
    const length = ChatsLimits.attachmentsWaitingBytes;
    for (let tries = 0; tries < 2; tries += 1) {
      const added = uploads.add("a.txt", { bytes: pieces(Buffer.from("x")), length });
      await expect(added).rejects.toMatchObject({ code: "invalid-request" });
    }
  });
});

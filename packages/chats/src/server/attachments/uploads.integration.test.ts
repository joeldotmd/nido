import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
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

  test("removes uploads after 7 days, and unfinished ones at the next start", async () => {
    const old = await add("old.txt", Buffer.from("old"));
    const kept = await add("kept.txt", Buffer.from("kept"));
    await makeOld(old.id, 7 * 24 + 1);
    await makeOld(kept.id, 7 * 24 - 1);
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
    await makeOld(old.id, 7 * 24 + 1);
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
      await makeOld(old.id, 7 * 24 + 1);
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
      await makeOld(old.id, 7 * 24 + 1);
      await next.removeOld();
      expect((await send("yes")).size).toBe(3);
    } finally {
      next.close();
    }
  });

  test("discards an unsent upload at once and frees its room", async () => {
    const large = await add("large.bin", Buffer.from("x"));
    await truncate(path.join(folder, large.id, "file"), ChatsLimits.attachmentsWaitingBytes);
    await uploads.start();
    await expect(add("next.txt", Buffer.from("next"))).rejects.toMatchObject({
      code: "uploads-full",
    });
    expect(await uploads.discard(large.id)).toBe(true);
    expect((await add("next.txt", Buffer.from("next"))).size).toBe(4);
    // A second window can ask again.
    expect(await uploads.discard(large.id)).toBe(true);
  });

  test("a message that arrives just after its file was removed still gets it", async () => {
    const quick = new Uploads(folder, undefined, undefined, 50);
    const sent = await add("sent.txt", Buffer.from("sent"));
    const unsent = await add("unsent.txt", Buffer.from("unsent"));
    expect(await quick.discard(sent.id)).toBe(true);
    expect(await quick.discard(unsent.id)).toBe(true);
    expect(await quick.find([sent.id])).toEqual([sent]);
    while ((await readdir(folder)).length > 1) await Bun.sleep(10);
    expect(await readdir(folder)).toEqual([sent.id]);
    expect(await readFile(path.join(folder, sent.id, "file"), "utf8")).toBe("sent");
    expect(await quick.discard(sent.id)).toBe(false);
    await expect(quick.find([unsent.id])).rejects.toMatchObject({ code: "attachment-not-found" });
  });

  test("deletes a removed upload at the next start", async () => {
    const file = await add("notes.txt", Buffer.from("one"));
    await uploads.discard(file.id);
    await uploads.start();
    expect(await readdir(folder)).toEqual([]);
  });

  test("a refused message leaves its other files unused", async () => {
    const file = await add("notes.txt", Buffer.from("one"));
    await expect(uploads.find([file.id, crypto.randomUUID()])).rejects.toMatchObject({
      code: "attachment-not-found",
    });
    expect(await uploads.discard(file.id)).toBe(true);
  });

  test("reports an upload that is deleted while a message takes it", async () => {
    const file = await add("notes.txt", Buffer.from("one"));
    const parse = JSON.parse;
    const read = spyOn(JSON, "parse").mockImplementation((text: string) => {
      rmSync(path.join(folder, file.id), { recursive: true });
      return parse(text);
    });
    try {
      await expect(uploads.find([file.id])).rejects.toMatchObject({
        code: "attachment-not-found",
        message: "File not found.",
      });
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      read.mockRestore();
    }
  });

  test("keeps a discarded upload that a message has used, also after a restart", async () => {
    const file = await add("notes.txt", Buffer.from("one"));
    // The message and the removal arrive together.
    const [found, removed] = await Promise.all([uploads.find([file.id]), uploads.discard(file.id)]);
    expect(found).toEqual([file]);
    expect(removed).toBe(false);
    expect(await new Uploads(folder).discard(file.id)).toBe(false);
    expect(await readdir(folder)).toEqual([file.id]);
  });

  test("keeps a discarded upload that a waiting message lists or might list", async () => {
    const file = await add("notes.txt", Buffer.from("one"));
    const listed = new Uploads(folder, undefined, async (ids) => new Set(ids));
    expect(await listed.discard(file.id)).toBe(false);
    const unreadable = new Uploads(folder, undefined, async () => {
      throw new Error("Unable to read the queue.");
    });
    await expect(unreadable.discard(file.id)).rejects.toThrow();
    expect(await readdir(folder)).toEqual([file.id]);
  });

  test("a file that doesn't arrive whole takes no room", async () => {
    const length = ChatsLimits.attachmentsWaitingBytes;
    for (let tries = 0; tries < 2; tries += 1) {
      const added = uploads.add("a.txt", { bytes: pieces(Buffer.from("x")), length });
      await expect(added).rejects.toMatchObject({ code: "invalid-request" });
    }
  });
});

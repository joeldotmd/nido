import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { text } from "node:stream/consumers";
import { untilSilent, UploadStalledError } from "./chats-byte-body.js";

describe("untilSilent", () => {
  test("ends both sides once nothing arrives", async () => {
    const source = new PassThrough();
    const bytes = untilSilent(source, 50);
    source.write("half");
    await expect(text(bytes)).rejects.toThrow(UploadStalledError);
    expect(source.destroyed).toBe(true);
  });

  test("gives every byte of a slow source that keeps sending", async () => {
    const source = new PassThrough();
    const read = text(untilSilent(source, 200));
    for (const piece of ["a", "b", "c", "d", "e"]) {
      source.write(piece);
      await Bun.sleep(60);
    }
    source.end();
    expect(await read).toBe("abcde");
  });
});

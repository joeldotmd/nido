import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { FileBytesError, openFileBytes, type ByteRange } from "./file-bytes.js";
import { ContentReadError } from "./read.js";
import { ContentInspectError } from "./types.js";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-file-bytes-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  await writeFile(join(nest.path, "inbox/digits.txt"), "0123456789");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const errorFrom = (path: string, range?: ByteRange) =>
  openFileBytes(nest.path, path, { range }).catch((caught: unknown) => caught);

describe("opening a file's bytes", () => {
  test("streams the whole file with its media type and cache details", async () => {
    const file = await openFileBytes(nest.path, "inbox/digits.txt");
    expect(file).toMatchObject({
      name: "digits.txt",
      mediaType: "text/plain",
      size: 10,
      range: null,
    });
    expect(file.etag).toMatch(/^"10:\d+"$/);
    expect(Number.isNaN(Date.parse(file.modifiedAt))).toBe(false);
    expect(await text(file.stream)).toBe("0123456789");

    const image = await openFileBytes(nest.path, "resources/samples/sample.png");
    image.stream.destroy();
    expect(image.mediaType).toBe("image/png");
  });

  test("streams one inclusive range, a suffix, or an end past the file", async () => {
    const cases: [ByteRange, string, { start: number; end: number }][] = [
      [{ start: 2, end: 4 }, "234", { start: 2, end: 4 }],
      [{ start: 7 }, "789", { start: 7, end: 9 }],
      [{ suffixLength: 3 }, "789", { start: 7, end: 9 }],
      [{ suffixLength: 50 }, "0123456789", { start: 0, end: 9 }],
      [{ start: 8, end: 99 }, "89", { start: 8, end: 9 }],
    ];
    for (const [range, expected, served] of cases) {
      const file = await openFileBytes(nest.path, "inbox/digits.txt", { range });
      expect(file.range).toEqual(served);
      expect(await text(file.stream)).toBe(expected);
    }
  });

  test("refuses a range the file can't serve", async () => {
    const ranges: ByteRange[] = [
      { start: 10 },
      { start: 5, end: 4 },
      { start: -1, end: 2 },
      { start: 1.5 },
      { suffixLength: 0 },
    ];
    for (const range of ranges) {
      const error = await errorFrom("inbox/digits.txt", range);
      expect(error).toBeInstanceOf(FileBytesError);
      expect(error).toMatchObject({ code: "invalid-range", size: 10 });
    }
  });

  test("refuses symlinks, paths outside the Nest, folders and missing files", async () => {
    await symlink(join(dir, "outside.txt"), join(nest.path, "inbox/outside-link.txt"));
    await writeFile(join(dir, "outside.txt"), "Outside.\n");
    for (const path of [
      "resources/syntax-tour-link/page.md",
      "inbox/outside-link.txt",
      "../outside.txt",
    ]) {
      const error = await errorFrom(path);
      expect(error).toBeInstanceOf(ContentInspectError);
      expect(error).toMatchObject({ code: "outside-root" });
    }
    expect(await errorFrom("resources/samples")).toBeInstanceOf(ContentReadError);
    const missing = await errorFrom("inbox/missing.txt");
    expect(missing).toBeInstanceOf(ContentInspectError);
    expect(missing).toMatchObject({ code: "not-found" });
  });

  test.skipIf(process.platform === "win32")(
    "refuses a FIFO without waiting for a writer",
    async () => {
      await promisify(execFile)("mkfifo", [join(nest.path, "inbox/pipe")]);
      expect(await errorFrom("inbox/pipe")).toBeInstanceOf(ContentReadError);
    },
  );
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, open, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LinePastEndError, readLines, type ReadLinesOptions } from "./line-read.js";

const CHUNK = 65_536;
let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-line-read-"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

async function lines(content: string | Uint8Array, options: ReadLinesOptions = {}) {
  await writeFile(join(root, "file.txt"), content);
  const read = await readLines(root, "file.txt", options);
  if (read.kind !== "text") throw new Error("The file wasn't read as text");
  return read;
}

describe("reading a file by line", () => {
  test("preserves line endings and returns the next line number", async () => {
    const file = "one\ntwo\r\nthree\nfour";
    const cases: [ReadLinesOptions, text: string, endLine: number, next: number | null][] = [
      [{}, file, 4, null],
      [{ endLine: 1 }, "one\n", 1, 2],
      [{ startLine: 2, endLine: 3 }, "two\r\nthree\n", 3, 4],
      [{ startLine: 4, endLine: 4 }, "four", 4, null],
      [{ startLine: 3, endLine: 99 }, "three\nfour", 4, null],
    ];
    for (const [options, text, endLine, nextStartLine] of cases) {
      expect(await lines(file, options)).toEqual({
        kind: "text",
        path: "file.txt",
        text,
        startLine: options.startLine ?? 1,
        endLine,
        totalLines: 4,
        nextStartLine,
        cutLines: [],
      });
    }
  });

  test("counts blank lines without adding a line after a final newline", async () => {
    expect((await lines("one\ntwo\n")).totalLines).toBe(2);
    expect((await lines("\n\n")).totalLines).toBe(2);
    // A lone carriage return is part of the line.
    expect((await lines("one\rtwo")).totalLines).toBe(1);
    expect(await lines("")).toMatchObject({ text: "", endLine: 0, totalLines: 0 });
  });

  test("reports the line count when the start is past the end of the file", async () => {
    for (const [content, startLine, totalLines] of [
      ["one\ntwo\n", 3, 2],
      ["", 1, 0],
    ] as const) {
      const error = await lines(content, { startLine, endLine: 9 }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LinePastEndError);
      expect(error).toMatchObject({ code: "line-past-end", totalLines });
    }
  });

  test("rejects invalid line ranges and byte limits", async () => {
    const wrong = [{ startLine: 0 }, { endLine: 1.5 }, { startLine: 3, endLine: 2 }];
    for (const options of [...wrong, { maxBytes: 0 }, { maxLineBytes: -1 }]) {
      await expect(lines("one\n", options)).rejects.toThrow(RangeError);
    }
  });

  test("preserves the byte order mark and handles CRLF across chunks", async () => {
    expect((await lines("\uFEFFone\n")).text).toBe("\uFEFFone\n");
    const split = `${"a".repeat(CHUNK - 1)}\r\ntwo`;
    expect(await lines(split, { maxLineBytes: 3 })).toMatchObject({
      text: "aaa\r\ntwo",
      totalLines: 2,
      cutLines: [1],
    });
    expect((await lines(split)).text).toBe(split);
  });

  test("includes page properties when reading a page folder", async () => {
    await mkdir(join(root, "garden"));
    await mkdir(join(root, "photos"));
    await writeFile(join(root, "garden", "page.md"), "---\ntitle: Garden\n---\n\nPlant beans.\n");
    expect(await readLines(root, "garden", { startLine: 2, endLine: 2 })).toMatchObject({
      path: "garden/page.md",
      text: "title: Garden\n",
      totalLines: 5,
    });
    await expect(readLines(root, "photos")).rejects.toMatchObject({ code: "not-readable" });
  });

  test("rejects missing files and paths that escape the root through .. or a symlink", async () => {
    const outside = await mkdtemp(join(tmpdir(), "nido-line-read-outside-"));
    try {
      await writeFile(join(outside, "page.md"), "Secret\n");
      await symlink(outside, join(root, "elsewhere"), "junction");
      for (const path of ["..", "elsewhere", "elsewhere/page.md"]) {
        await expect(readLines(root, path)).rejects.toMatchObject({ code: "outside-root" });
      }
      await expect(readLines(root, "gone.txt")).rejects.toMatchObject({ code: "not-found" });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("detecting binary files", () => {
  test("accepts a UTF-8 character split across chunks", async () => {
    const text = `${"a".repeat(CHUNK - 1)}é🍎\nlast`;
    expect((await lines(text)).text).toBe(text);
  });

  test("detects NUL bytes and invalid UTF-8 beyond the requested range", async () => {
    const start = Buffer.from(`one\n${"a".repeat(CHUNK)}\n`);
    for (const ending of [[0], [0xff], [0xc3], [0xc3, 0x0a]]) {
      const bytes = Buffer.concat([start, Buffer.from(ending)]);
      await writeFile(join(root, "file.bin"), bytes);
      expect(await readLines(root, "file.bin", { endLine: 1 })).toEqual({
        kind: "binary",
        path: "file.bin",
        size: bytes.length,
      });
    }
  });
});

describe("byte limits", () => {
  test("stops before the next line if it would exceed the total byte limit", async () => {
    const cut = await lines("one\ntwo\nthree\n", { maxBytes: 10 });
    expect(cut).toMatchObject({ text: "one\ntwo\n", endLine: 2, nextStartLine: 3, cutLines: [] });
    expect((await lines("one\ntwo\n", { maxBytes: 8 })).nextStartLine).toBeNull();
  });

  test("shortens oversized lines without splitting UTF-8 characters", async () => {
    expect(await lines("aé🍎z\nnext\n", { maxBytes: 5 })).toMatchObject({
      text: "aé\n",
      endLine: 1,
      nextStartLine: 2,
      cutLines: [1],
    });
    expect(await lines("short\nmuch longer\nshort", { maxLineBytes: 5 })).toMatchObject({
      text: "short\nmuch \nshort",
      nextStartLine: null,
      cutLines: [2],
    });
  });

  test("reads the last ten lines of a 50 MB file without buffering the whole file", async () => {
    const path = join(root, "large.log");
    const block = Buffer.from(`${"x".repeat(99)}\n`.repeat(10_000));
    const file = await open(path, "w");
    try {
      for (let written = 0; written < 50; written += 1) await file.write(block);
    } finally {
      await file.close();
    }
    // Run the read in a separate process to isolate it from earlier tests. The operating system
    // records peaks that polling can miss. On Linux, use `VmHWM` because a high initial `maxRSS`
    // from the parent can hide an increase during the read.
    const script = `
      const { readLines } = await import(${JSON.stringify(import.meta.resolve("./line-read.js"))});
      const [root, path] = process.argv.slice(1);
      const peak = async () => {
        if (process.platform !== "linux") return process.resourceUsage().maxRSS * 1024;
        const status = await Bun.file("/proc/self/status").text();
        return Number(/VmHWM:\\s+(\\d+) kB/.exec(status)[1]) * 1024;
      };
      const before = await peak();
      const read = await readLines(root, path, { startLine: 499_991, endLine: 500_000 });
      const used = (await peak()) - before;
      const file = Bun.file(root + "/" + path);
      const copies = [await file.bytes(), await file.bytes()];
      const usedByCopies = (await peak()) - before;
      console.log(JSON.stringify({ read, used, usedByCopies, size: copies[0].length }));
    `;
    const child = Bun.spawn([process.execPath, "-e", script, root, "large.log"], {
      stdout: "pipe",
      stderr: "inherit",
    });
    const output = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    const { read, used, usedByCopies, size } = JSON.parse(output);
    expect(read).toMatchObject({ endLine: 500_000, totalLines: 500_000, nextStartLine: null });
    expect(size).toBe(50 * block.length);
    expect(used).toBeLessThan(size);
    // Holding two copies must push the measured increase above the file size. Otherwise a broken
    // measurement could let the read pass.
    expect(usedByCopies).toBeGreaterThan(size);
  });
});

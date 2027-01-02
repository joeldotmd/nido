import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { SAVE_ATTEMPTS, type PageFileSystem } from "./page-file-save.js";
import {
  MAX_EDITED_TEXT_BYTES,
  replaceText,
  replaceTextInFile,
  type TextReplacement,
} from "./text-replace.js";

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-text-replace-"));
  nest = join(dir, "nest");
  await mkdir(nest);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const read = (path: string) => readFile(join(nest, path), "utf8");

/** Return the saved text on success or the outcome if Core refused the edits. */
async function edited(path: string, text: string, ...edits: TextReplacement[]) {
  await writeFile(join(nest, path), text);
  const outcome = await replaceTextInFile(nest, path, edits);
  const after = await read(path);
  if (outcome.status === "replaced") return after;
  expect(after).toBe(text);
  return outcome;
}

describe("replaceText", () => {
  test("replaces one match or all matches and reports the count", () => {
    expect(replaceText("one two", [{ oldText: "two", newText: "$& $1" }])).toEqual({
      text: "one $& $1",
      replaced: 1,
    });
    const all = { oldText: "a", newText: "aa", all: true };
    expect(replaceText("a-a-a", [all])).toEqual({ text: "aa-aa-aa", replaced: 3 });
  });

  test("applies edits in order and identifies the edit with no match", () => {
    const first = { oldText: "one", newText: "two" };
    expect(replaceText("one", [first, { oldText: "two", newText: "3" }])).toEqual({
      text: "3",
      replaced: 2,
    });
    expect(replaceText("one", [first, first])).toEqual({ status: "no-match", edit: 1 });
  });

  test("reports the match count and line numbers of the first matches", () => {
    const x = { oldText: "x", newText: "y" };
    expect(replaceText("x\n\nx\nx", [x])).toEqual({
      status: "several-matches",
      edit: 0,
      count: 3,
      lines: [1, 3, 4],
    });
    expect(replaceText("x\n".repeat(9), [x])).toMatchObject({ count: 9, lines: [1, 2, 3, 4, 5] });
    expect(replaceText("aaa", [{ oldText: "aa", newText: "b" }])).toMatchObject({
      status: "several-matches",
      count: 2,
    });
  });

  test("reports the first edit that would exceed the byte limit", () => {
    const double = { oldText: "a", newText: "aa", all: true };
    const doubles = Array.from({ length: 50 }, () => double);
    expect(replaceText("a", doubles, 1024)).toEqual({
      status: "too-large",
      edit: 10,
      maxBytes: 1024,
    });
    // Each é takes two bytes in UTF-8.
    const accents = [{ newText: "é".repeat(5) }];
    expect(replaceText("", accents, 10)).toMatchObject({ replaced: 1 });
    expect(replaceText("", accents, 9)).toMatchObject({ status: "too-large", edit: 0 });
    // Replacing `\n` removes one byte. Replacing `\r\n` removes two.
    const breaks = [{ oldText: "\n", newText: "bbb", all: true }];
    expect(replaceText("\r\n\n\n", breaks, 9)).toMatchObject({ text: "bbbbbbbbb" });
    expect(replaceText("\r\n\n\n", breaks, 8)).toMatchObject({ status: "too-large" });
  });

  test("preserves line endings across batches of replacements", () => {
    const edit = [{ oldText: "a", newText: "b\n", all: true }];
    expect(replaceText("a".repeat(25_000), edit)).toEqual({
      text: "b\n".repeat(25_000),
      replaced: 25_000,
    });
    expect(replaceText("a\r\n".repeat(25_000), edit)).toMatchObject({
      text: "b\r\n\r\n".repeat(25_000),
    });
  });

  test("adds text at the end on a line of its own", () => {
    const add = [{ newText: "end" }];
    expect(replaceText("", add)).toEqual({ text: "end", replaced: 1 });
    expect(replaceText("a", add)).toMatchObject({ text: "a\nend" });
    expect(replaceText("a\n", add)).toMatchObject({ text: "a\nend\n" });
    expect(replaceText("a\r\n", [{ newText: "b\nc\n" }])).toMatchObject({
      text: "a\r\nb\r\nc\r\n",
    });
  });

  test("matches LF and CRLF in CRLF files and preserves untouched line endings", () => {
    const text = "a\r\nb\r\n\r\nc\nd\r\n";
    const edit = (oldText: string, newText: string) => replaceText(text, [{ oldText, newText }]);
    expect(edit("a\nb", "A\nB")).toMatchObject({ text: "A\r\nB\r\n\r\nc\nd\r\n" });
    expect(edit("b\r\n\r\nc", "x")).toMatchObject({ text: "a\r\nx\nd\r\n" });
    expect(edit("\nd", "\nD")).toMatchObject({ text: "a\r\nb\r\n\r\nc\r\nD\r\n" });
    expect(replaceText("a\nb\nc\r\n", [{ oldText: "a", newText: "1\n2" }])).toMatchObject({
      text: "1\n2\nb\nc\r\n",
    });
    expect(replaceText("a\nb", [{ oldText: "a\r\nb", newText: "x" }])).toMatchObject({
      status: "no-match",
    });
  });
});

describe("replaceTextInFile", () => {
  test("edits a page folder, a Markdown file, and any other text file", async () => {
    const edit = [{ oldText: "old", newText: "new" }];
    await mkdir(join(nest, "garden"));
    for (const file of ["garden/page.md", "note.md", "config.toml"]) {
      await writeFile(join(nest, file), "\uFEFFold\n");
    }
    for (const path of ["garden", "note.md", "config.toml"]) {
      expect(await replaceTextInFile(nest, path, edit)).toEqual({
        status: "replaced",
        replaced: 1,
      });
    }
    for (const file of ["garden/page.md", "note.md", "config.toml"]) {
      expect(await read(file)).toBe("\uFEFFnew\n");
    }
  });

  test("skips the write if an edit fails or the text stays the same", async () => {
    const file = join(nest, "a.txt");
    expect(
      await edited("a.txt", "one", { oldText: "one", newText: "1" }, { oldText: "2", newText: "" }),
    ).toEqual({ status: "no-match", edit: 1 });
    const before = await stat(file);
    await replaceTextInFile(nest, "a.txt", [{ oldText: "one", newText: "one" }]);
    expect((await stat(file)).ino).toBe(before.ino);
  });

  test("leaves the file unchanged if a later edit would exceed the size limit", async () => {
    const edits = [
      { oldText: "b", newText: "c" },
      { oldText: "a", newText: "a".repeat(100_000), all: true },
    ];
    expect(await edited("a.txt", `b${"a".repeat(1000)}`, ...edits)).toEqual({
      status: "too-large",
      edit: 1,
      maxBytes: MAX_EDITED_TEXT_BYTES,
    });
  });

  test("keeps the page's ID", async () => {
    const id = "0197a3c4-7d2e-7c1a-9b3f-1234567890ab";
    const other = "0197a3c4-7d2e-7c1a-9b3f-ba0987654321";
    const head = `---\ntitle: Beans\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\n`;
    const text = `${head}Sow in March.\n`;
    const run = (oldText: string, newText: string, from = text) =>
      edited("beans.md", from, { oldText, newText });
    const refused = (problem: "added" | "changed" | "removed" | "unreadable") => ({
      status: "page-id" as const,
      problem,
    });

    expect(await run("title: Beans", "title: Runner beans")).toContain("title: Runner beans");
    expect(await run("March", "April")).toBe(`${head}Sow in April.\n`);
    expect(await run(id, other)).toEqual(refused("changed"));
    expect(await run(id, "new")).toEqual(refused("changed"));
    expect(await run(head, "")).toEqual(refused("removed"));
    expect(await run("---\ntitle", "Hi\n---\ntitle")).toEqual(refused("removed"));
    expect(await run("title: Beans", "---")).toEqual(refused("removed"));
    expect(await run("title: Beans", "title: a: b")).toEqual(refused("unreadable"));
    expect(await run("nido.page.v1", "mine")).toEqual(refused("unreadable"));
    expect(await run("Sow", `${head}Sow`, "Sow\n")).toEqual(refused("added"));
    const broken = `${head.replace("Beans", "a: b")}Sow`;
    expect(await run("Sow", broken, "Sow\n")).toEqual(refused("unreadable"));
    expect(await run("Sow", "---\ntags: [a]\n---\nSow", "Sow\n")).toContain("tags");
    expect(await edited("beans.txt", text, { oldText: id, newText: other })).toContain(other);
  });

  test("allows edits and a repair when the page's metadata was already unreadable", async () => {
    const id = "0197a3c4-7d2e-7c1a-9b3f-1234567890ab";
    const nido = `nido:\n  schema: nido.page.v1\n  id: ${id}\n---\n`;
    const text = `---\ntitle: a: b\n${nido}Hi\n`;
    expect(await edited("a.md", text, { oldText: "Hi", newText: "Ho" })).toContain("Ho");
    const repaired = await edited("a.md", text, { oldText: "a: b", newText: "a, b" });
    expect(repaired).toBe(`---\ntitle: a, b\n${nido}Hi\n`);
    const changed = { oldText: `a: b\n${nido}`, newText: `a\n${nido.replace("0ab", "0ff")}` };
    expect(await edited("a.md", text, changed)).toEqual({ status: "page-id", problem: "changed" });
  });

  test("preserves concurrent changes and stops after three attempts", async () => {
    const file = join(nest, "a.txt");
    let writes = 0;
    const busy = (times: number): PageFileSystem => ({
      ...nodeFileSystem,
      readBytes: async (path) => {
        const bytes = await nodeFileSystem.readBytes(path);
        if (path === file && writes < times) await writeFile(file, `old ${(writes += 1)}`);
        return bytes;
      },
    });
    const edit = [{ oldText: "old", newText: "new" }];
    await writeFile(file, "old");
    expect(await replaceTextInFile(nest, "a.txt", edit, { fs: busy(1) })).toMatchObject({
      status: "replaced",
    });
    expect(await read("a.txt")).toBe("new 1");

    writes = 0;
    await writeFile(file, "old");
    expect(await replaceTextInFile(nest, "a.txt", edit, { fs: busy(99) })).toEqual({
      status: "changed-again",
    });
    expect(writes).toBe(SAVE_ATTEMPTS);
    expect(await read("a.txt")).toBe(`old ${SAVE_ATTEMPTS}`);
  });

  test("leaves a read-only file as it is", async () => {
    await writeFile(join(nest, "a.txt"), "old");
    await chmod(join(nest, "a.txt"), 0o444);
    const edit = [{ oldText: "old", newText: "new" }];
    expect(await replaceTextInFile(nest, "a.txt", edit)).toEqual({ status: "read-only" });
    expect(await read("a.txt")).toBe("old");
  });

  test("rejects folders, binary or missing files, symlinks, and protected or external paths", async () => {
    const files = { "a.png": "\0", "../secret.txt": "a", ".nido/a.txt": "a", "repo/.git/a": "a" };
    for (const folder of ["folder", ".nido", "repo/.git"]) {
      await mkdir(join(nest, folder), { recursive: true });
    }
    for (const [path, text] of Object.entries(files)) await writeFile(join(nest, path), text);
    await symlink(join(dir, "secret.txt"), join(nest, "link.txt"));
    await symlink(dir, join(nest, "out"));
    const reasons = [];
    for (const path of [
      "folder",
      "link.txt",
      "out/secret.txt",
      "missing.txt",
      ...Object.keys(files),
    ]) {
      const run = replaceTextInFile(nest, path, [{ newText: "b" }]);
      reasons.push(
        await run.then(
          () => path,
          (error: Error) => error.name,
        ),
      );
    }
    expect(reasons).toEqual([
      "ContentReadError",
      "ContentReadError",
      "ContentInspectError",
      "ContentInspectError",
      "ContentReadError",
      "ContentInspectError",
      "ProtectedContentPathError",
      "ProtectedContentPathError",
    ]);
    for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
  });
});

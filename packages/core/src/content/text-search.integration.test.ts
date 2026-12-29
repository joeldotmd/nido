import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeGitRepository } from "../testing/git-repository.js";
import { openNestFile } from "./file-bytes.js";
import { readLines } from "./line-read.js";
import {
  searchText,
  type FoundFile,
  type TextQuery,
  type TextSearchFiles,
  type TextSearchOptions,
  type TextSearchSummary,
} from "./text-search.js";
import { MAX_SEARCHED_BYTES } from "./text-search-read.js";

const HIDING = { hideDotfiles: true, hideGitIgnored: true, patterns: [], showHidden: false };
const FOLDER = { folder: ".", hidden: HIDING };
/** The engine can take seconds to give up on this expression with `SLOW_LINE`. */
const SLOW = { text: "^(a+)+$", regex: true };
/** The engine never finishes matching this expression against 4,000 consecutive `a`s. */
const ENDLESS = { text: ".*.*.*.*=x", regex: true };
const SLOW_LINE = `${"a".repeat(40)}!`;

let root = "";

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-text-search-")));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
}

function start(query: string | TextQuery, options?: TextSearchOptions, files?: TextSearchFiles) {
  const asked = typeof query === "string" ? { text: query } : query;
  const search = searchText(root, files ?? FOLDER, asked, options);
  if (search.status !== "ready") throw new Error(search.status);
  return search.results;
}

async function run(...args: Parameters<typeof start>) {
  const files: FoundFile[] = [];
  let summary: TextSearchSummary | undefined;
  for await (const result of start(...args)) {
    if (result.kind === "file") files.push(result);
    else summary = result;
  }
  if (!summary) throw new Error("Unable to read the summary. The search ended without one.");
  return { files, summary, paths: files.map(({ path }) => path) };
}

describe("file search", () => {
  test("returns matches in path order and a summary without writing files", async () => {
    await write("b.ts", "const total = 1;\n\nprint(total);\n");
    await write("a/c.ts", "Total\n");
    await write("z.ts", "nothing\n");
    const { files, summary, paths } = await run("total");
    expect(paths).toEqual(["a/c.ts", "b.ts"]);
    expect(files[1]).toEqual({
      kind: "file",
      path: "b.ts",
      cut: false,
      lines: [
        { line: 1, text: "const total = 1;", matches: [{ start: 6, end: 11 }], offset: 0 },
        { line: 3, text: "print(total);", matches: [{ start: 6, end: 11 }], offset: 0 },
      ],
    });
    expect(summary).toEqual({
      kind: "summary",
      searchedFiles: 3,
      matchedFiles: 2,
      matches: 3,
      notTextFiles: 0,
      tooLarge: [],
      unreadable: [],
      unreadableFolders: 0,
      cutBy: [],
    });
    expect((await readdir(root)).sort()).toEqual(["a", "b.ts", "z.ts"]);
  });

  test("returns the same lines for a folder and an explicit path list", async () => {
    await write("garden/page.md", "---\ntitle: Beans\n---\nbeans\n");
    await write("garden/notes.md", "more beans\n");
    await write("list.txt", "beans\r\nbeans");
    const walked = await run("beans");
    const paths = ["garden/notes.md", "garden", "garden/page.md", "list.txt"];
    const listed = await run("beans", {}, { paths });
    expect(listed).toEqual(walked);
    expect(walked.paths).toEqual(["garden/notes.md", "garden/page.md", "list.txt"]);
    // Both search and `readLines` count Page properties when numbering lines.
    const { line } = walked.files[1]!.lines[1]!;
    expect(line).toBe(4);
    expect(await readLines(root, "garden", { startLine: line, endLine: line })).toMatchObject({
      text: "beans\n",
    });
  });

  test("returns paths relative to the root when searching a subfolder", async () => {
    await write("src/one/a.ts", "hit");
    await write("b.ts", "hit");
    const include = ["./one/*.ts"];
    const { paths } = await run("hit", { include }, { folder: "src", hidden: HIDING });
    expect(paths).toEqual(["src/one/a.ts"]);
  });

  test("skips hidden and Git-ignored files unless explicitly included", async () => {
    await writeGitRepository(root);
    await write(".gitignore", "build/\n");
    await write("build/out.ts", "hit");
    await write(".env", "hit");
    await write("a.ts", "hit");
    await write(".nido/secret.ts", "hit");
    expect((await run("hit")).paths).toEqual(["a.ts"]);
    const hidden = { ...HIDING, showHidden: true };
    const shown = await run("hit", {}, { folder: ".", hidden });
    expect(shown.paths).toEqual([".env", "a.ts", "build/out.ts"]);
  });

  test("applies include and exclude patterns to folders and path lists", async () => {
    for (const path of ["a.ts", "a.test.ts", "old/b.ts", "src/c.TS", "d.md"]) {
      await write(path, "hit");
    }
    const options = { include: ["*.ts"], exclude: ["*.test.ts", "old"] };
    expect((await run("hit", options)).paths).toEqual(["a.ts", "src/c.TS"]);
    const listed = { paths: ["old/b.ts", "a.ts", "d.md"] };
    expect((await run("hit", options, listed)).paths).toEqual(["a.ts"]);
    expect((await run("hit", { ...options, pathCaseSensitive: true })).paths).toEqual(["a.ts"]);
  });

  test("counts binary files and replaces invalid UTF-8 sequences", async () => {
    await write("photo.jpg", Buffer.from([0x68, 0x69, 0x74, 0]));
    await write("latin.txt", Buffer.from([0xe9, 0x20, 0x68, 0x69, 0x74]));
    const { files, summary } = await run("hit");
    expect(summary).toMatchObject({ notTextFiles: 1, searchedFiles: 1 });
    expect(files[0]!.lines[0]!.text).toBe("\ufffd hit");
  });

  test("searches 2 MB files and reports larger text files by path and size", async () => {
    const line = `${"x".repeat(1023)}\n`;
    const content = `${line.repeat(MAX_SEARCHED_BYTES / 1024 - 1)}${"x".repeat(1021)}hit`;
    await write("exact.txt", content);
    await write("larger.txt", `${content}!`);
    await write("video.mp4", Buffer.alloc(MAX_SEARCHED_BYTES + 1));
    const { paths, summary } = await run("hit");
    expect(paths).toEqual(["exact.txt"]);
    expect(summary).toMatchObject({
      tooLarge: [{ path: "larger.txt", size: MAX_SEARCHED_BYTES + 1 }],
      notTextFiles: 1,
    });
  });

  test("reports unreadable files and continues searching", async () => {
    await write("a.txt", "hit");
    await write("locked.txt", "hit");
    const openFile: typeof openNestFile = async (rootPath, path) => {
      if (path === "locked.txt") throw Object.assign(new Error("denied"), { code: "EACCES" });
      return openNestFile(rootPath, path);
    };
    const paths = ["gone.txt", "locked.txt", "../out.txt", "a.txt"];
    const found = await run("hit", { openFile }, { paths });
    expect(found.paths).toEqual(["a.txt"]);
    expect(found.summary.unreadable).toEqual([
      { path: "gone.txt", reason: "it doesn't exist" },
      { path: "locked.txt", reason: "permission denied" },
      { path: "../out.txt", reason: "it's outside the folder or a symlink" },
    ]);
  });

  test.skipIf(process.platform === "win32")("never follows a symlink", async () => {
    await write("real.txt", "hit");
    await symlink("real.txt", join(root, "link.txt"));
    expect((await run("hit")).paths).toEqual(["real.txt"]);
    const listed = await run("hit", {}, { paths: ["link.txt"] });
    expect(listed.paths).toEqual([]);
    expect(listed.summary.unreadable).toHaveLength(1);
  });
});

describe("input validation", () => {
  test("identifies invalid queries and path patterns and rejects invalid limits", () => {
    const problem = (query: TextQuery, options?: TextSearchOptions) =>
      searchText(root, FOLDER, query, options);
    expect(problem({ text: "" })).toEqual({ status: "invalid-text", problem: "empty" });
    expect(problem({ text: "a\nb" })).toEqual({ status: "invalid-text", problem: "line-break" });
    expect(problem({ text: "a\\nb", regex: true })).toEqual({
      status: "invalid-text",
      problem: "line-break",
    });
    expect(problem({ text: "total(", regex: true })).toMatchObject({
      status: "invalid-text",
      problem: "unclosed-parenthesis",
    });
    expect(problem({ text: "a" }, { exclude: ["*.ts", "src/[ab"] })).toEqual({
      status: "invalid-pattern",
      pattern: "src/[ab",
      problem: "unclosed-bracket",
    });
    expect(() => problem({ text: "a" }, { maxMatches: 0 })).toThrow(RangeError);
  });
});

for (const regex of [false, true]) {
  describe(`limits with ${regex ? "a regular expression" : "plain text"}`, () => {
    const query = { text: "hit", regex };

    beforeEach(async () => {
      for (const path of ["a.txt", "b.txt", "c.txt"]) await write(path, "hit\nhit\nhit\n");
    });

    test("reports which limit excluded results", async () => {
      const all = await run(query, { maxMatches: 9, maxMatchesPerFile: 3, maxFiles: 3 });
      expect(all.summary).toMatchObject({ matches: 9, cutBy: [] });

      const matches = await run(query, { maxMatches: 4 });
      expect(matches.summary).toMatchObject({ matches: 4, matchedFiles: 2, cutBy: ["matches"] });
      expect(matches.files.map(({ cut }) => cut)).toEqual([false, true]);
      const between = await run(query, { maxMatches: 3 });
      expect(between.summary).toMatchObject({ matches: 3, matchedFiles: 1, cutBy: ["matches"] });

      const perFile = await run(query, { maxMatchesPerFile: 1 });
      expect(perFile.summary).toMatchObject({ matches: 3, cutBy: ["matches-per-file"] });

      const files = await run(query, { maxFiles: 2 });
      expect(files.paths).toEqual(["a.txt", "b.txt"]);
      expect(files.summary).toMatchObject({ matches: 6, cutBy: ["files"] });

      const entries = await run(query, {}, { ...FOLDER, maxEntries: 1 });
      expect(entries.summary).toMatchObject({ matchedFiles: 1, cutBy: ["entries"] });
    });

    test("honors cancellation before and during a search but ignores it afterward", async () => {
      const before = await run(query, { signal: AbortSignal.abort() });
      expect(before.summary).toMatchObject({ searchedFiles: 0, cutBy: ["signal"] });

      const during = new AbortController();
      const results: (FoundFile | TextSearchSummary)[] = [];
      for await (const result of start(query, { signal: during.signal })) {
        results.push(result);
        during.abort();
      }
      expect(results).toMatchObject([{ path: "a.txt" }, { matchedFiles: 1, cutBy: ["signal"] }]);

      const after = new AbortController();
      const complete = await run(query, { signal: after.signal });
      after.abort();
      expect(complete.summary.cutBy).toEqual([]);
    });
  });
}

test("accepts time limits beyond the maximum timer delay", async () => {
  await write("a.txt", "hit");
  const { summary } = await run("hit", { maxTimeMs: Number.MAX_SAFE_INTEGER });
  expect(summary).toMatchObject({ matches: 1, cutBy: [] });
});

test("frees the process slot on abort even if the caller stops reading", async () => {
  for (const path of ["a.txt", "b.txt"]) await write(path, "hit");
  const query = { text: "hit", regex: true };
  for (let search = 0; search < 2; search += 1) {
    const cancel = new AbortController();
    await start(query, { signal: cancel.signal }).next();
    cancel.abort();
  }
  const { summary } = await run(query, { maxTimeMs: 5000 });
  expect(summary).toMatchObject({ matches: 2, cutBy: [] });
}, 20_000);

test("ends the child process even if the caller stops at the summary", async () => {
  await write("a.txt", "hit");
  const query = { text: "hit", regex: true };
  for (let search = 0; search < 2; search += 1) {
    const { value } = await start(query, { signal: AbortSignal.abort() }).next();
    expect(value).toMatchObject({ kind: "summary", cutBy: ["signal"] });
  }
  const { summary } = await run(query, { maxTimeMs: 10_000 });
  expect(summary).toMatchObject({ matches: 1, cutBy: [] });
}, 20_000);

test("returns on timeout even if the file never opens", async () => {
  await write("a.txt", "hit");
  const drive = Promise.withResolvers<never>();
  drive.promise.catch(() => undefined);
  const { summary } = await run("hit", { openFile: () => drive.promise, maxTimeMs: 500 });
  expect(summary).toMatchObject({ searchedFiles: 0, cutBy: ["time"] });
  // Leaving this read pending would tie up a shared read slot and could hang other tests.
  drive.reject(Object.assign(new Error("The drive is gone."), { code: "EIO" }));
});

describe("slow regular expressions", () => {
  test("returns partial results by the deadline while timers keep running", async () => {
    await write("a.txt", "aaa\n");
    await write("b.txt", SLOW_LINE);
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 10);
    const { paths, summary } = await run(SLOW, { maxTimeMs: 5000 });
    clearInterval(timer);
    // On fast machines, the engine may give up before the search times out.
    expect(["time", "expression"]).toContain(summary.cutBy[0]!);
    expect(paths).toEqual(["a.txt"]);
    expect(ticks).toBeGreaterThan(10);
  }, 20_000);

  test("warns when the engine may have given up on a line", async () => {
    await write("b.txt", SLOW_LINE);
    const { summary } = await run(SLOW);
    expect(summary).toMatchObject({ searchedFiles: 1, matches: 0, cutBy: ["expression"] });
  }, 60_000);

  test("runs another search after repeated timeouts", async () => {
    await write("b.txt", "a".repeat(4000));
    for (let search = 0; search < 3; search += 1) await run(ENDLESS, { maxTimeMs: 300 });
    const { summary } = await run({ text: "a+$", regex: true });
    expect(summary).toMatchObject({ matches: 1, cutBy: [] });
  }, 60_000);
});

test("reports startup failures and still finds plain text", async () => {
  await write("a.txt", "hit");
  const options = { bunPath: join(root, "missing") };
  for (let search = 0; search < 3; search += 1) {
    const { summary } = await run({ text: "hit", regex: true }, options);
    expect(summary).toMatchObject({ searchedFiles: 0, cutBy: ["expression-unavailable"] });
    expect(summary.detail).toContain("Unable to run the regular expression.");
  }
  expect((await run("hit", options)).summary).toMatchObject({ matches: 1, cutBy: [] });
  // Failed starts must leave a slot available for the next search.
  expect((await run({ text: "hit", regex: true })).summary).toMatchObject({ matches: 1 });
});

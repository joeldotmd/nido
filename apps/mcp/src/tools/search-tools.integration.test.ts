import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  hasWordIndex,
  loadRegisteredNests,
  moveToTrash,
  savedHomeMissingMessage,
  updateWordIndexes,
} from "@nido/core";
import {
  buildSampleHome,
  canLockFolders,
  nodeFileSystem,
  writeGitRepository,
} from "@nido/core/testing";
import type { z } from "zod";
import { fetchTool, globTool, grepTool, searchTool } from "./index.js";
import type { Tool, ToolContext } from "./tool.js";

const GARDEN_ID = "0199f3a2-0000-7000-8000-000000000001";
const CLUB_ID = "0199f3a2-0000-7000-8000-000000000002";
const MOVED_ID = "0199f3a2-0000-7000-8000-000000000003";
const TENT_ID = "0199f3a2-0000-7000-8000-000000000005";
const TRASHED_ID = "0199f3a2-0000-7000-8000-000000000004";
const page = (title: string, id: string | null, body: string) =>
  `---\ntitle: ${title}\nnido:\n  schema: nido.page.v1\n${id ? `  id: ${id}\n` : ""}---\n\n${body}`;
const gardenPage = { kind: "page", title: "Garden", id: GARDEN_ID } as const;

let dir = "";
let homePath = "";
let personal = "";
let work = "";
let shop = "";

async function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
}

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-search-")));
  const home = await buildSampleHome(dir, { variant: "full" });
  homePath = home.homePath;
  personal = home.nests[0]!.path;
  work = home.nests[1]!.path;
  shop = join(homePath, "repos/seed-shop");
  await write(personal, {
    "garden/page.md": page(
      "Garden",
      GARDEN_ID,
      "Plant the runner beans in May.\nRunner beans again.",
    ),
    "garden/tools/page.md": page("Shed", null, "A spade."),
    "garden/seed-list.txt": "runner beans\n",
    "garden/.secret/plan.txt": "runner beans\n",
  });
  await write(work, {
    "club/page.md": page("Garden", CLUB_ID, "Runner beans go in the second bed."),
    "old/page.md": page("Compost", MOVED_ID, "Turn it."),
    "gone/page.md": page("Gone", TRASHED_ID, "Bye."),
  });
  await writeGitRepository(shop);
  await write(shop, {
    ".gitignore": "*.log\n",
    ".github/ci.yml": "total(\n",
    "debug.log": "total(\n",
    "src/cart.ts": "// cart\nexport function total(items) {\n  return total(items);\n}\n",
    "src/Tax.ts": "export const TOTAL = 1;\n",
    "src/large.ts": `total(${" ".repeat(2 * 1024 * 1024)}`,
  });
});

afterAll(() => rm(dir, { recursive: true, force: true }));

const contextWith = (more: Partial<ToolContext> = {}): ToolContext => ({
  folder: dir,
  findHome: async () => homePath,
  idMaps: new Map(),
  foundPages: new Map(),
  ...more,
});

async function run<Input extends z.ZodType, Output extends z.ZodType>(
  tool: Tool<Input, Output>,
  input: z.input<Input>,
  context = contextWith(),
) {
  const { answer } = await tool.run(tool.input.parse(input), context);
  expect<unknown>(tool.output.parse(answer)).toEqual(answer);
  return answer;
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

describe("glob", () => {
  const found = async (input: z.input<typeof globTool.input>) =>
    (await run(globTool, input)).matches.map(({ relPath }) => relPath);

  test("returns folder-relative paths, file sizes, and page details", async () => {
    const path = join(personal, "garden");
    const size = (await readFile(join(path, "page.md"))).length;
    expect(await run(globTool, { pattern: "./*.md", path })).toEqual({
      pattern: "./*.md",
      matches: [{ relPath: "page.md", size, page: gardenPage }],
      count: 1,
      truncated: false,
    });
    expect(await run(globTool, { pattern: "src/*.ts", root: "seed-shop", maxResults: 1 })).toEqual({
      pattern: "src/*.ts",
      matches: [{ relPath: "src/Tax.ts", size: 24 }],
      count: 1,
      truncated: true,
      truncatedReason: "max-results",
    });
  });

  test("always skips .git and shows hidden and ignored files only on request", async () => {
    const root = "seed-shop";
    const src = ["src/Tax.ts", "src/cart.ts", "src/large.ts"];
    expect(await found({ pattern: "**/*", root })).toEqual(src);
    expect(await found({ pattern: ".github/**", root })).toEqual([".github/ci.yml"]);
    const all = { dot: true, includeGitIgnored: true };
    expect(await found({ pattern: "**/*", root, ...all })).toEqual([
      ".github/ci.yml",
      ".gitignore",
      "debug.log",
      ...src,
    ]);
    expect(await found({ pattern: "t*.ts", root })).toEqual([]);
    expect(await found({ pattern: "t*.ts", root, caseSensitive: false })).toEqual(["src/Tax.ts"]);
    expect(await found({ pattern: "**/*", root, exclude: ["src"] })).toEqual([]);
  });

  test("uses the user's hide patterns and the agent's dotfile setting", async () => {
    const settings = join(homePath, ".nido/settings/settings.json");
    const before = await readFile(settings, "utf8").catch(() => null);
    await mkdir(dirname(settings), { recursive: true });
    await writeFile(
      settings,
      JSON.stringify({ "files.hideDotfiles": false, "files.hide": ["garden/*.txt"] }),
    );
    try {
      const path = join(personal, "garden");
      expect(await found({ pattern: "*.txt", path })).toEqual([]);
      expect(await found({ pattern: "*.txt", path, dot: true })).toEqual([".secret/plan.txt"]);
    } finally {
      await (before === null ? rm(settings) : writeFile(settings, before));
    }
  });
});

describe("where to look", () => {
  test("explains how to fix an invalid root, path, or pattern", async () => {
    const reasons: [{ root?: string; path?: string }, string][] = [
      [{}, "the search needs a starting folder. Give a `root` name or an absolute `path`"],
      [{ root: "seed-shop", path: shop }, "you supplied both `root` and `path`. Choose just one"],
      [{ root: "shed" }, "the root `shed` isn't listed. Use `list_roots` to check the name"],
      [
        { path: join(shop, "missing") },
        "the path wasn't found. Use `list_directory` to list the parent folder",
      ],
      [
        { path: "src" },
        "the path is relative. Give an absolute path that starts with a root's path from `list_roots`",
      ],
      [
        { path: join(shop, "src/cart.ts") },
        "the path points to a file. Use `read_file` to read it",
      ],
      [
        { path: join(shop, ".git") },
        "the search can't enter `.git` or `.nido`. Choose a folder outside both",
      ],
    ];
    for (const [where, reason] of reasons) {
      expect(await failure(run(globTool, { pattern: "*", ...where }))).toBe(
        `Unable to find files: ${reason}.`,
      );
    }
    expect(await failure(run(globTool, { pattern: "/src", root: "seed-shop" }))).toBe(
      "Unable to use pattern `/src`: remove the first `/`.",
    );
  });

  test("adds a correction only when the pattern error needs one", async () => {
    const root = "seed-shop";
    const cases: [string, string][] = [
      ["", "Unable to use the pattern: it's empty. Give a file name or pattern."],
      ["[a", 'Unable to use pattern `[a`: it has a "[" without its "]". Add the missing `]`.'],
      ["{a", 'Unable to use pattern `{a`: it has a "{" without its "}". Add the missing `}`.'],
    ];
    for (const [pattern, message] of cases) {
      expect(await failure(run(globTool, { pattern, root }))).toBe(message);
    }
    expect(await failure(run(grepTool, { pattern: "a\nb", root }))).toBe(
      "Unable to search the files: matches can't include line breaks. Search for one line at a time.",
    );
    expect(await failure(run(grepTool, { pattern: "", root }))).toBe(
      "Unable to search the files: `pattern` is empty. Give some text to search for.",
    );
    const expressions: [string, string][] = [
      ["(", 'has a "(" without its ")"'],
      [")", 'has a ")" without its "("'],
      ["[", 'has a "[" without its "]"'],
      ["*", "isn't valid"],
    ];
    for (const [pattern, problem] of expressions) {
      expect(await failure(run(grepTool, { pattern, root }))).toBe(
        `Unable to search the files: the regular expression ${problem}. Set \`literal\` to true to search for the exact text.`,
      );
    }
  });

  test("points to list_roots when the saved Home can't be found", async () => {
    const context = contextWith({
      findHome: async () => {
        throw new Error(savedHomeMissingMessage(homePath));
      },
    });
    const reason = "the list of roots couldn't be read. Call `list_roots` for details.";
    expect(await failure(run(searchTool, { query: "word" }, context))).toBe(
      `Unable to search: ${reason}`,
    );
    expect(await failure(run(globTool, { pattern: "*", root: "work" }, context))).toBe(
      `Unable to find files: ${reason}`,
    );
    expect(await failure(run(fetchTool, { id: "unknown" }, context))).toBe(
      `Unable to fetch \`unknown\`: ${reason}`,
    );
  });

  test("finds the repository in the starting folder without a Home", async () => {
    const context = contextWith({ folder: shop, findHome: async () => null });
    const { count } = await run(globTool, { pattern: "cart.ts", root: "seed-shop" }, context);
    expect(count).toBe(1);
    expect((await run(searchTool, { query: "cart" }, context)).searched).toEqual({
      repositories: ["seed-shop"],
    });
    expect(await failure(run(fetchTool, { id: GARDEN_ID }, context))).toContain(
      "Use `search` again to get a current ID.",
    );
  });
});

describe("when time runs out before page lookups begin", () => {
  afterEach(() => spyOn(performance, "now").mockRestore());

  test("lists pages as files and reports how many lookups it skipped", async () => {
    let now = 0;
    spyOn(performance, "now").mockImplementation(() => now);
    const slow = () => ({
      ...contextWith(),
      // Simulate a 15s search by advancing the clock when each tool passes the signal to its search.
      get signal() {
        now += 15_000;
        return undefined;
      },
    });
    const path = join(personal, "garden");
    const listed = await run(globTool, { pattern: "*.md", path }, slow());
    expect(listed.matches.map((match) => [match.relPath, match.page])).toEqual([
      ["page.md", undefined],
      ["tools/page.md", undefined],
    ]);
    expect(listed).toMatchObject({ truncated: false, pagesNotLookedUp: 2 });
    const searched = await run(grepTool, { pattern: "beans", path }, slow());
    expect(searched).toMatchObject({ totalMatches: 3, pagesNotLookedUp: 1 });
    const { results, pagesNotLookedUp } = await run(
      searchTool,
      { query: "plant the runner beans", root: "personal" },
      slow(),
    );
    expect(results.map(({ id }) => id)).toEqual(["personal:garden"]);
    expect(pagesNotLookedUp).toBe(1);
  });
});

describe("grep", () => {
  test("returns matches with line numbers, surrounding lines, and page details", async () => {
    expect(await run(grepTool, { pattern: "beans", path: join(personal, "garden") })).toEqual({
      pattern: "beans",
      files: [
        {
          relPath: "page.md",
          page: gardenPage,
          matches: [
            { line: 8, text: "Plant the runner beans in May." },
            { line: 9, text: "Runner beans again." },
          ],
        },
        { relPath: "seed-list.txt", matches: [{ line: 1, text: "runner beans" }] },
      ],
      totalMatches: 3,
      truncated: false,
    });
    const code = await run(grepTool, {
      pattern: "total\\(",
      root: "seed-shop",
      context: 1,
      after: 0,
    });
    expect(code).toEqual({
      pattern: "total\\(",
      files: [
        {
          relPath: "src/cart.ts",
          matches: [
            {
              line: 2,
              text: "export function total(items) {",
              before: [{ line: 1, text: "// cart" }],
            },
            {
              line: 3,
              text: "  return total(items);",
              before: [{ line: 2, text: "export function total(items) {" }],
            },
          ],
        },
      ],
      totalMatches: 2,
      truncated: false,
      notSearched: [
        {
          relPath: "src/large.ts",
          reason:
            "Unable to search the file: it's larger than 2 MB. Use `read_file` to read the lines you need.",
        },
      ],
    });
  });

  test("applies case, hidden file, and result limit settings to plain text searches", async () => {
    const search = async (more: Partial<z.input<typeof grepTool.input>>) => {
      const input = { pattern: "total(", root: "seed-shop", literal: true, ...more };
      const { files, truncatedReason } = await run(grepTool, input);
      return [
        ...files.map(({ relPath }) => relPath),
        ...(truncatedReason ? [truncatedReason] : []),
      ];
    };
    expect(await search({})).toEqual(["src/cart.ts"]);
    expect(await search({ includeHidden: true, includeGitIgnored: true })).toEqual([
      ".github/ci.yml",
      "debug.log",
      "src/cart.ts",
    ]);
    expect(await search({ include: [".github/**"] })).toEqual([".github/ci.yml"]);
    expect(await search({ pattern: "total", caseSensitive: false })).toEqual([
      "src/Tax.ts",
      "src/cart.ts",
    ]);
    expect(await search({ maxMatches: 1 })).toEqual(["src/cart.ts", "max-matches"]);
    expect(await search({ maxMatchesPerFile: 1 })).toEqual(["src/cart.ts", "max-matches-per-file"]);
    expect(await search({ includeHidden: true, maxFiles: 1 })).toEqual([
      ".github/ci.yml",
      "max-files",
    ]);
  });

  test.skipIf(!canLockFolders)("tells the user which file grep couldn't read", async () => {
    const path = join(dir, "restricted");
    await mkdir(path);
    await writeFile(join(path, "locked.txt"), "secret", { mode: 0o000 });
    expect((await run(grepTool, { path, pattern: "word" })).notSearched).toEqual([
      {
        relPath: "locked.txt",
        reason:
          "Unable to search the file: permission denied. Tell the user which path you couldn't read.",
      },
    ]);
  });

  test("stops when the call is canceled", async () => {
    await write(dir, { "slow/line.txt": `${"a".repeat(40)}!\n` });
    const cancel = new AbortController();
    const context = contextWith({ signal: cancel.signal });
    const input = { pattern: "(a|aa)+$", path: join(dir, "slow") };
    const started = performance.now();
    setTimeout(() => cancel.abort(), 200);
    await run(grepTool, input, context);
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});

describe("search", () => {
  test("lists each page with the same title in two Nests once, then matching files", async () => {
    const answer = await run(searchTool, { query: "RUNNER béans" });
    expect(answer).toMatchObject({
      results: [
        {
          id: GARDEN_ID,
          kind: "page",
          title: "Garden",
          root: "personal",
          path: join(personal, "garden"),
        },
        {
          id: CLUB_ID,
          kind: "page",
          title: "Garden",
          root: "work",
          path: join(work, "club"),
          snippet: "Runner beans go in the second bed.",
        },
        {
          id: "personal:garden/seed-list.txt",
          title: "garden/seed-list.txt",
          root: "personal",
          path: join(personal, "garden/seed-list.txt"),
        },
      ],
      count: 3,
      searched: { nests: ["personal", "work"], repositories: ["seed-shop"] },
      truncated: false,
      tooLargeFiles: 1,
    });
    expect(answer.results[2]).not.toHaveProperty("kind");
    expect(answer).not.toHaveProperty("notFinished");
  });

  describe("with a word index", () => {
    let indexedDir = "";
    let indexedHome = "";
    beforeAll(async () => {
      indexedDir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-index-")));
      const home = await buildSampleHome(indexedDir, { variant: "demo" });
      indexedHome = home.homePath;
      const file = join(home.nests[0]!.path, "indexed.txt");
      await writeFile(file, "beans\n");
      // The indexer skips files changed in the last 2s.
      const hourAgo = Date.now() / 1000 - 3600;
      await utimes(file, hourAgo, hourAgo);
      await writeGitRepository(join(indexedHome, "repos/shop"));
      const nestIds = new Set((await loadRegisteredNests(indexedHome)).map(({ id }) => id));
      const wanted = { nestIds, repositories: true };
      for await (const { result } of updateWordIndexes(indexedHome, wanted)) {
        expect(result).toBe("current");
      }
    });
    afterAll(() => rm(indexedDir, { recursive: true, force: true }));
    const indexedContext = () =>
      contextWith({ folder: indexedDir, findHome: async () => indexedHome });

    test("uses a Nest's word index", async () => {
      const search = join(indexedHome, ".nido", "search");
      const names = await readdir(search, { recursive: true });
      // Only the index contains "walnut".
      for (const name of names.filter((name) => name.endsWith(".sqlite"))) {
        const db = new Database(join(search, name));
        db.run(
          "INSERT OR REPLACE INTO text (rowid, body) SELECT id, 'beans walnut' FROM files WHERE path = 'indexed.txt'",
        );
        db.run("INSERT INTO words VALUES ('walnut')");
        db.close();
      }
      expect((await run(searchTool, { query: "walnut" }, indexedContext())).count).toBe(1);
    });

    test("recognizes an indexed repository", async () => {
      const inHome = (folder: string) => ({
        homePath: indexedHome,
        folder: join(indexedHome, folder),
      });
      expect(await hasWordIndex(inHome("repos/shop"))).toBe(true);
      expect(await hasWordIndex(inHome("repos/other"))).toBe(false);
    });

    test("stops searching a slow repository soon after indexed Nests finish", async () => {
      const slow = join(indexedHome, "repos/slow");
      await writeGitRepository(slow);
      await write(slow, { "beans.txt": "beans\n" });
      const stat = nodeFileSystem.stat;
      const spy = spyOn(nodeFileSystem, "stat").mockImplementation((path) =>
        path === join(slow, "beans.txt") ? new Promise(() => {}) : stat(path),
      );
      try {
        const start = performance.now();
        const answer = await run(searchTool, { query: "beans" }, indexedContext());
        const seconds = (performance.now() - start) / 1000;
        expect(answer).toMatchObject({
          results: [{ title: "indexed.txt" }],
          notFinished: { repositories: ["slow"] },
          hint: expect.stringContaining("`root`"),
          truncatedReason: "time",
        });
        // The slow repository would otherwise use the full 13s search budget.
        expect(seconds).toBeGreaterThan(1.9);
        expect(seconds).toBeLessThan(10);
      } finally {
        spy.mockRestore();
        await rm(slow, { recursive: true });
      }
    }, 30_000);
  });

  test("ranks titles first and omits results that match fewer words", async () => {
    const titles = async (query: string) =>
      (await run(searchTool, { query })).results.map(({ root, title }) => `${root} ${title}`);
    // No item in either Nest matches both words.
    expect(await titles("cart total")).toEqual(["seed-shop src/cart.ts"]);
    expect((await titles("shed"))[0]).toBe("personal Shed");
    expect(await titles("qqqq")).toEqual([]);
    // `.github/ci.yml` and `debug.log`, which Git ignores, contain “total” too.
    expect(await titles("total")).toEqual(["seed-shop src/Tax.ts", "seed-shop src/cart.ts"]);
    expect(await failure(titles(" "))).toBe(
      "Unable to search: `query` is empty. Give some text to search for.",
    );
    expect(await failure(run(searchTool, { query: "shed", root: "shed" }))).toBe(
      "Unable to search: the root `shed` isn't listed. Use `list_roots` to check the name.",
    );
  });

  test("counts results beyond the first 100", async () => {
    const files = Array.from({ length: 105 }, (_, index) => [`many/${index}.txt`, "kohlrabi"]);
    await write(shop, Object.fromEntries(files));
    try {
      const answer = await run(searchTool, { query: "kohlrabi" });
      expect(answer).toMatchObject({ count: 105, truncated: true, truncatedReason: "max-results" });
      expect(answer.results).toHaveLength(100);
      expect(answer).not.toHaveProperty("notFinished");
    } finally {
      await rm(join(shop, "many"), { recursive: true });
    }
  });

  describe("when time runs out", () => {
    let now = 0;
    afterEach(() => spyOn(performance, "now").mockRestore());

    test("names the places it didn't search", async () => {
      spyOn(performance, "now").mockImplementation(() => now);
      const context = {
        ...contextWith(),
        // The tool reads the signal once per root. Advance the clock by 10s for each search.
        get signal() {
          now += 10_000;
          return undefined;
        },
      };
      expect(await run(searchTool, { query: "runner beans" }, context)).toMatchObject({
        count: 3,
        searched: { nests: ["personal", "work"] },
        notFinished: { repositories: ["seed-shop"] },
        truncated: true,
        truncatedReason: "time",
      });
    });
  });

  test("continues after a Nest fails to open unless it's the only one requested", async () => {
    await rename(work, `${work}-away`);
    try {
      const answer = await run(searchTool, { query: "runner beans" });
      expect(answer).toMatchObject({ count: 2, notFinished: { nests: ["work"] } });
      expect(await failure(run(searchTool, { query: "beans", root: "work" }))).toBe(
        "Unable to search: the root's folder wasn't found. Use `list_roots` to check its path.",
      );
      expect(await failure(run(grepTool, { pattern: "beans", root: "work" }))).toBe(
        "Unable to search the files: the root's folder wasn't found. Use `list_roots` to check its path.",
      );
    } finally {
      await rename(`${work}-away`, work);
    }
  });

  test("searches a worktree only when named as the root", async () => {
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
        cwd: shop,
      });
    git("add", "src/cart.ts");
    git("commit", "-m", "cart");
    expect(git("worktree", "add", "-b", "fix-cart", ".worktrees/fix-cart").exitCode).toBe(0);
    const root = "seed-shop/.worktrees/fix-cart";
    const roots = async (input: z.input<typeof searchTool.input>) =>
      (await run(searchTool, input)).results.map((result) => result.root);
    expect(await roots({ query: "function total" })).toEqual(["seed-shop"]);
    expect(await roots({ query: "function total", root })).toEqual([root]);
    expect((await run(fetchTool, { id: `${root}:src/cart.ts` })).title).toBe("src/cart.ts");
  });
});

describe("fetch", () => {
  test("reads the page at the path found by search and finds it again if it moves", async () => {
    const context = contextWith();
    await write(work, { "tent/page.md": page("Tent", TENT_ID, "Canvas marquee.") });
    const [found] = (await run(searchTool, { query: "marquee" }, context)).results;
    expect(found?.id).toBe(TENT_ID);
    expect((await run(fetchTool, { id: TENT_ID }, context)).title).toBe("Tent");
    // Using the path from `search` lets `fetch` skip building the ID maps.
    expect(context.idMaps.size).toBe(0);
    await rename(join(work, "tent"), join(work, "camp"));
    expect((await run(fetchTool, { id: TENT_ID }, context)).title).toBe("Tent");
    await write(work, { "copy/page.md": page("Tent", TENT_ID, "Canvas marquee copy.") });
    const both = (await run(searchTool, { query: "marquee" }, contextWith())).results;
    expect(both.map(({ id }) => id).sort()).toEqual(["work:camp", "work:copy"]);
  });

  test("opens the right copy when separate searches find the same page ID", async () => {
    const context = contextWith();
    const id = "0199f3a2-0000-7000-8000-0000000000aa";
    await write(work, {
      "twin/page.md": page("Twin original", id, "Quillwort."),
      "twin-copy/page.md": page("Twin copy", id, "Bogbean."),
    });
    const found = async (query: string) =>
      (await run(searchTool, { query }, context)).results.map((result) => result.id);
    const title = async (found: string) => (await run(fetchTool, { id: found }, context)).title;
    expect(await found("quillwort")).toEqual([id]);
    expect(await found("bogbean")).toEqual(["work:twin-copy"]);
    expect(await found("quillwort")).toEqual([id]);
    expect(await title(id)).toBe("Twin original");
    expect(await title("work:twin-copy")).toBe("Twin copy");
    // Once the first page is gone, the next search can use the page ID for the copy.
    await rm(join(work, "twin"), { recursive: true });
    expect(await found("bogbean")).toEqual([id]);
    expect(await title(id)).toBe("Twin copy");
  });

  test("reads pages by ID even after a move and files by root and path", async () => {
    const context = contextWith();
    expect(await run(fetchTool, { id: GARDEN_ID }, context)).toEqual({
      id: GARDEN_ID,
      title: "Garden",
      text: await readFile(join(personal, "garden/page.md"), "utf8"),
      page: { ...gardenPage, children: [{ title: "Shed", path: join(personal, "garden/tools") }] },
    });
    expect((await run(fetchTool, { id: MOVED_ID }, context)).title).toBe("Compost");
    await rename(join(work, "old"), join(work, "heap"));
    expect((await run(fetchTool, { id: MOVED_ID }, context)).title).toBe("Compost");
    expect((await run(fetchTool, { id: "personal:garden/tools" })).page?.title).toBe("Shed");
    const long = `${"x".repeat(5_000)}\n`;
    await write(shop, { "long.txt": long });
    expect(await run(fetchTool, { id: "seed-shop:long.txt" })).toEqual({
      id: "seed-shop:long.txt",
      title: "long.txt",
      text: long,
    });
  });

  test("rejects paths outside the root, large files, images, unknown IDs, and trashed pages", async () => {
    await writeFile(join(dir, "outside.txt"), "secret");
    await symlink(join(dir, "outside.txt"), join(shop, "link.txt"));
    await moveToTrash(work, "gone", { authority: "local-cli" });
    const big = join(shop, "src/large.ts");
    const image = join(personal, "resources/samples/sample.png");
    await writeFile(join(shop, "binary.dat"), Buffer.from([0, 1, 2]));
    await writeFile(
      join(shop, "large.png"),
      Buffer.concat([await readFile(image), Buffer.alloc(4 * 1024 * 1024)]),
    );
    const missing = "no current result matches this ID. Use `search` again to get a current ID";
    const reasons: [string, string][] = [
      [
        "seed-shop:binary.dat",
        "the file is binary or not valid UTF-8. Tell the user you can't read it as text",
      ],
      [
        "seed-shop:large.png",
        "the image is larger than 4 MB. Tell the user it's too large to view",
      ],
      [
        "seed-shop:../../../outside.txt",
        "the path leads outside its root. Use an ID from `search`",
      ],
      ["seed-shop:link.txt", "the path leads outside its root. Use an ID from `search`"],
      ["seed-shop:nothing.ts", missing],
      ["0199f3a2-0000-7000-8000-00000000ffff", missing],
      [TRASHED_ID, missing],
      [
        "seed-shop:src/large.ts",
        `the file is larger than 256 KB. Use \`read_file\` with \`${big}\``,
      ],
      [
        "personal:resources/samples/sample.png",
        `the file is an image. Use \`read_file\` with \`${image}\``,
      ],
    ];
    for (const [id, reason] of reasons) {
      expect(await failure(run(fetchTool, { id }))).toBe(`Unable to fetch \`${id}\`: ${reason}.`);
    }
  });

  test.skipIf(process.platform === "win32")("accepts colons in root names", async () => {
    const odd = join(homePath, "repos/seed-shop:old");
    await writeGitRepository(odd);
    await write(odd, { "a.txt": "old shop" });
    expect((await run(fetchTool, { id: "seed-shop:old:a.txt" })).text).toBe("old shop");
    await rm(odd, { recursive: true });
  });
});

test("finding, searching, and fetching leave files unchanged", async () => {
  const snapshot = async () => {
    const files = await readdir(homePath, { recursive: true, withFileTypes: true });
    const contents = files
      .filter((file) => file.isFile())
      .map(async ({ parentPath, name }) => {
        const path = join(parentPath, name);
        return `${path} ${Bun.hash(await readFile(path))}`;
      });
    return (await Promise.all(contents)).sort();
  };
  const before = await snapshot();
  await run(globTool, { pattern: "**/*", root: "personal" });
  await run(grepTool, { pattern: "spade", root: "personal" });
  const { results } = await run(searchTool, { query: "spade" });
  // This page has no ID. Searching and fetching it must leave it that way.
  expect(results.map(({ id }) => id)).toEqual(["personal:garden/tools"]);
  await run(fetchTool, { id: "personal:garden/tools" });
  expect(await snapshot()).toEqual(before);
});

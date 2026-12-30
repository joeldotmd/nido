import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { canLockFolders } from "../testing/index.js";
import { nodeGitRepositoryService } from "./git-repository.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import { searchRanked, type RankedSearchOptions } from "./ranked-search.js";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-ranked-search-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

const page = (title: string, body: string, more = "") =>
  `---\ntitle: ${title}\n${more}nido:\n  schema: nido.page.v1\n---\n\n${body}\n`;

async function search(query: string, options: Partial<RankedSearchOptions> = {}) {
  const found = await searchRanked(root, query, {
    hidden: { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: true },
    inNest: true,
    maxResults: 100,
    ...options,
  });
  if (!found) throw new Error("The query has no words.");
  return found;
}

const shown = async (query: string, options?: Partial<RankedSearchOptions>) =>
  (await search(query, options)).items.map(({ rank, path }) => `${rank} ${path}`);

test("ranks name and title matches first and lists each page once", async () => {
  await write({
    "garden/page.md": page("Garden", "The garden. Garden, garden."),
    "a/page.md": page("Garden plan", "Nothing"),
    "garden/seeds.txt": "Beans",
    "b/page.md": page("Meetings", "See you in the garden"),
    "GARDEN.txt": "",
    "c/page.md": page("Kitchen", "Soup"),
  });
  expect(await shown("garden")).toEqual([
    "same-name garden",
    "same-name GARDEN.txt",
    "phrase-in-name a",
    "phrase-in-path garden/seeds.txt",
    "phrase-in-text b",
  ]);
  const { items, count } = await search("garden", { maxResults: 1 });
  expect(items).toEqual([
    {
      path: "garden",
      filePath: "garden/page.md",
      title: "Garden",
      rank: "same-name",
      snippet: "The garden. Garden, garden.",
    },
  ]);
  expect(count).toBe(5);
});

test("returns only items that match the most query words", async () => {
  await write({
    "trees/page.md": page("Apple trees", "Prune in March"),
    "march/page.md": page("March", "Prune the trees, then the apple"),
    "pears/page.md": page("Pears", "Prune in winter"),
  });
  const all = await search("prune apple TREES");
  expect(all).toMatchObject({ count: 2, matchedWords: 3, words: 3, cutBy: null });
  expect(await shown("apple trees")).toEqual(["same-name trees", "words-in-text march"]);
  const some = await search("winter pears greenhouse");
  expect(some.items.map(({ path }) => path)).toEqual(["pears"]);
  expect(some).toMatchObject({ matchedWords: 2, words: 3 });
  expect(await search("greenhouse")).toMatchObject({ items: [], count: 0, matchedWords: 0 });
  expect(
    await searchRanked(root, "  ", {
      ...some,
      hidden: DEFAULT_HIDDEN_RULES,
      inNest: true,
      maxResults: 1,
    }),
  ).toBeNull();
});

test("shows page text around matches and omits frontmatter from snippets", async () => {
  await write({
    "long/page.md": page("Long", `${"a ".repeat(100)}Résumé here\nand ${"b ".repeat(200)}`),
    "draft/page.md": page("Draft", "First words", "status: waiting\n"),
    "photo.png": "photo",
  });
  const [long] = (await search("resume")).items;
  expect(long?.snippet).toStartWith("a a");
  expect(long?.snippet).toContain("a Résumé here and b");
  expect(long?.snippet.length).toBeLessThanOrEqual(80 + "résumé".length + 160);
  expect((await search("waiting")).items[0]).toMatchObject({
    path: "draft",
    snippet: "First words",
  });
  expect((await search("photo")).items[0]).toMatchObject({ path: "photo.png", snippet: "" });
  // Nido's own block would make every page match.
  expect((await search("nido.page.v1")).count).toBe(0);
});

test("uses titles only for pages and Collection items", async () => {
  await write({
    "tasks/page.md": page("Tasks", "").replace("nido:\n", "nido:\n  collection: {}\n"),
    "tasks/buy.md": "---\ntitle: Shopping\n---\nBread\n",
    "notes.md": "---\ntitle: Shopping\n---\nMilk\n",
  });
  expect((await search("shopping")).items.map(({ path, title }) => [path, title])).toEqual([
    ["tasks/buy.md", "Shopping"],
    ["notes.md", null],
  ]);
  const outside = await search("tasks", { inNest: false });
  expect(outside.items.map(({ path, title }) => [path, title])).toContainEqual([
    "tasks/page.md",
    null,
  ]);
});

test("skips hidden files and matches binary and oversized files by name", async () => {
  await write({
    ".secret/beans.txt": "beans",
    ".nido/beans.json": "beans",
    "beans.bin": "\0beans",
    "large.txt": `beans${" ".repeat(2 * 1024 * 1024)}`,
    "large-beans.txt": `peas${" ".repeat(2 * 1024 * 1024)}`,
  });
  expect(await shown("beans")).toEqual(["same-name beans.bin", "phrase-in-name large-beans.txt"]);
});

test("reports why search stopped and leaves files unchanged", async () => {
  await write({ "beans/page.md": page("Beans", "Plant"), "other/page.md": page("Other", "beans") });
  const before = await contents();
  expect(await search("beans", { signal: AbortSignal.abort() })).toMatchObject({ cutBy: "signal" });
  expect(await search("beans", { maxResults: 1 })).toMatchObject({ count: 2, cutBy: "results" });
  expect(await search("beans", { maxEntries: 1 })).toMatchObject({ cutBy: "entries" });
  expect(await contents()).toEqual(before);
});

test("skips remaining paths after cancellation", async () => {
  await write({ "beans.txt": "", "z/beans.txt": "", "z/.git/HEAD": "" });
  const cancel = new AbortController();
  const found = await search("beans", {
    signal: cancel.signal,
    git: {
      ...nodeGitRepositoryService,
      // Cancel while listing `z`, when the search has paths but hasn't read any files.
      findRepositoryRoot: async (path) => {
        if (path.endsWith("z")) cancel.abort();
        return null;
      },
    },
  });
  expect(found).toMatchObject({ count: 0, cutBy: "signal" });
});

test("matches the word 'title' in text but ignores the property name", async () => {
  await write({
    "book/page.md": page("Book", "The title of the book"),
    "soup/page.md": page("Soup", "Leek"),
    "loose.md": page("Leek", "Soup"),
  });
  expect(await shown("title")).toEqual(["phrase-in-text book"]);
  expect(await shown("leek")).toEqual(["phrase-in-text loose.md", "phrase-in-text soup"]);
});

test("counts all matches and returns only the highest-ranked results", async () => {
  const files = Object.fromEntries(
    Array.from({ length: 40 }, (_, index) => [`${String(index).padStart(2, "0")}.txt`, "beans"]),
  );
  await write({ ...files, "z/beans.txt": "", "z/page.md": page("Beans", "") });
  const { items, count, cutBy } = await search("beans", { maxResults: 3 });
  expect(items.map(({ path }) => path)).toEqual(["z", "z/beans.txt", "00.txt"]);
  expect({ count, cutBy }).toEqual({ count: 42, cutBy: "results" });
});

test.skipIf(!canLockFolders)(
  "counts unreadable files and folders and oversized files",
  async () => {
    await write({
      "open.txt": "beans",
      "locked.txt": "beans",
      "large.txt": "beans".repeat(500_000),
      "shut/page.md": page("Shut", "beans"),
    });
    await chmod(join(root, "locked.txt"), 0);
    await chmod(join(root, "shut"), 0);
    const found = await search("beans");
    await chmod(join(root, "shut"), 0o755);
    expect(found).toMatchObject({
      count: 1,
      unreadableFolders: 1,
      unreadableFiles: 1,
      tooLargeFiles: 1,
      cutBy: null,
    });
  },
);

async function contents() {
  const paths = await readdir(root, { recursive: true });
  const files = [];
  for (const path of paths.sort()) {
    const { mtimeMs } = await stat(join(root, path));
    files.push([
      path,
      mtimeMs,
      path.endsWith(".md") ? await readFile(join(root, path), "utf8") : "",
    ]);
  }
  return files;
}

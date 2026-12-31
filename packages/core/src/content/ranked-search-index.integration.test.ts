import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  rename,
  rm,
  stat,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runAction, searchAction, searchTextAction } from "../action-runs/index.js";
import { nodeGitRepositoryService } from "./git-repository.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { FOLDER_HIDDEN_RULES } from "./item-search.js";
import { searchRanked } from "./ranked-search.js";
import { repositoryIndexId, wordIndexPath } from "./word-index/place.js";
import { updateWordIndex, updateWordIndexes } from "./word-index/update.js";

const NEST_ID = "0199f3a2-0000-7000-8000-000000000001";

const ONLY_REPOSITORIES = { nestIds: new Set<string>(), repositories: true };

const describeFile = nodeFileSystem.describe;

let home: string;
let nest: string;
let indexPath: string;
let writtenAt: number;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "nido-ranked-search-index-"));
  nest = join(home, "nests", "sample");
  await mkdir(join(home, ".nido"));
  await mkdir(nest, { recursive: true });
  indexPath = wordIndexPath(home, NEST_ID);
  writtenAt = Date.now() / 1000 - 3600;
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Give each write a distinct stamp older than the 2s cutoff. */
async function write(name: string, text: string | Uint8Array): Promise<void> {
  const file = join(nest, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  writtenAt += 1;
  await utimes(file, writtenAt, writtenAt);
}

const page = (title: string, body: string, more = "") =>
  `---\ntitle: ${title}\n${more}nido:\n  schema: nido.page.v1\n---\n\n${body}\n`;

const SAMPLE: Record<string, string> = {
  "garden/page.md": page("Garden", "Beans, peas and an apple tree. Email the club."),
  "jardín/page.md": page("El jardín", "La sesión de riego y las sesiones de poda.", "tags: [ai]\n"),
  "reunion/page.md": page("Reunio\u0301n", "Sesio\u0301n del a\u0303no: an\u0303o y man\u0303ana."),
  "tasks/page.md": page("Tasks", "").replace("nido:\n", "nido:\n  collection: {}\n"),
  "tasks/prune.md":
    "---\ntitle: Prune apple trees\n---\nIn March, before the apple_tree flowers.\n",
  "notes.md": "---\ntitle: Apple tree\n---\nThe apple, tree by tree. AI helps: ai-tools.\n",
  "src/button.tsx": "export function ToggleButton() { return total(cart) + count_all; }\n",
  "src/native.cpp": "// Written in C++17, not C. abc++;\n",
  "release/v1.2.3.txt": "Version 1.2.3 follows v1.2.2.\n",
  "release/log.txt": "v1.2.3 fixes foo.bar() and foo bar\n",
  "привет.txt": "Новый ГОД начался\n",
  "東京.txt": "東京都の天気\n",
  "copied.txt": "tool\u200Bbox and ship\u200B\u200Bment\n",
  "λόγος.txt": "Ο ΛΟΓΟΣ\n",
  "λόγοι.txt": "Οι λόγοι\n",
  "old.txt": "ſet in 5 µs\n",
  "empty.md": "",
};

const QUERIES = {
  words: ["garden", "beans", "BEANS peas", "tree apple", "missing", "apple missing", "title"],
  phrases: ["apple tree", "apple trees", "apple-tree", "by tree", "beans button", "foo bar"],
  accents: ["sesion", "sesión", "sesiones", "sesio\u0301n riego", "jardin", "ano", "año", "mañana"],
  parts: ["ai", "a", "an ai", "to", "button", "toggle", "ton", "ea", "c", "v1"],
  signs: [
    "total(",
    "total(cart)",
    "c++",
    "c++17",
    "++",
    "v1.2.3",
    "1.2.3",
    "count_all",
    "box",
    "bo",
  ],
  "signs in phrases": [
    "foo.bar",
    "bar() and",
    "(apple",
    "apple, tree",
    '"beans" OR *',
    "nido.page.v1",
  ],
  "other scripts": [
    "год",
    "го",
    "новый год",
    "ничего",
    "京",
    "東京",
    "天気 都",
    "λογος",
    "λογοσ",
    "λογοι",
    "μs",
    "set",
  ],
};
const SOME_QUERIES = ["beans", "apple tree", "sesion", "ai", "button", "c++", "v1.2.3", "(apple"];

const NO_REPOSITORY = { ...nodeGitRepositoryService, findRepositoryRoot: async () => null };

async function search(query: string, path?: string) {
  const options = {
    inNest: true,
    hidden: FOLDER_HIDDEN_RULES,
    maxResults: 100,
    indexPath: path,
    git: NO_REPOSITORY,
  };
  const found = await searchRanked(nest, query, options);
  if (!found) throw new Error("The query has no words.");
  return found;
}

const update = () => updateWordIndex(home, { id: NEST_ID, rootPath: nest, inNest: true });

async function expectSameResults(queries = SOME_QUERIES): Promise<void> {
  const answers = (path?: string) =>
    Promise.all(queries.map(async (query) => ({ query, ...(await search(query, path)) })));
  const [indexed, direct] = await Promise.all([answers(indexPath), answers()]);
  expect(indexed).toEqual(direct);
}

const paths = async (query: string) =>
  (await search(query, indexPath)).items.map(({ path }) => path).sort();

async function changeIndex(change: (db: Database) => void): Promise<void> {
  const db = new Database(indexPath, { readwrite: true });
  change(db);
  db.close();
}

async function registerNest(): Promise<void> {
  await mkdir(join(nest, ".nido"));
  const nests = [{ id: NEST_ID, slug: "sample", path: "nests/sample" }];
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));
}

async function writeSample(): Promise<void> {
  for (const [name, text] of Object.entries(SAMPLE)) await write(name, text);
}

test.each(Object.entries(QUERIES))(
  "gives the same results with and without the index for %s",
  async (_kind, queries) => {
    await writeSample();
    await update();
    await expectSameResults(queries);
  },
);

test("matches ai and c++ at word starts and button anywhere", async () => {
  await writeSample();
  await update();
  expect(await paths("ai")).toEqual(["jardín", "notes.md"]);
  expect(await paths("button")).toEqual(["src/button.tsx"]);
  expect(await paths("c++")).toEqual(["src/native.cpp"]);
  expect(await paths("sesion")).toEqual(["jardín", "reunion"]);
});

test("uses the index until the file changes", async () => {
  await writeSample();
  await update();
  // Only the index contains “walnut”, so a match proves search used it.
  await changeIndex((db) => {
    db.run(
      "INSERT OR REPLACE INTO text (rowid, body) SELECT id, 'walnut' FROM files WHERE path = 'empty.md'",
    );
    db.run("INSERT INTO words VALUES ('walnut')");
  });
  expect(await paths("walnut")).toEqual(["empty.md"]);
  await write("empty.md", "Nothing");
  expect(await paths("walnut")).toEqual([]);
});

test("reflects additions, edits, moves, and deletions before the next update", async () => {
  await writeSample();
  await update();
  await write("garden/page.md", page("Garden", "Only cucumbers"));
  await write("added.md", "beans");
  await rename(join(nest, "notes.md"), join(nest, "moved.md"));
  await rm(join(nest, "src/button.tsx"));
  // Skip backdating to exercise the 2s cutoff.
  await writeFile(join(nest, "empty.md"), "beans");
  expect(await paths("beans")).toEqual(["added.md", "empty.md"]);
  await expectSameResults();
});

test("reads files missing from a partially built index", async () => {
  await writeSample();
  await update();
  await changeIndex((db) => {
    db.run("DELETE FROM text WHERE rowid % 2 = 0");
    db.run("DELETE FROM files WHERE id % 2 = 0");
    db.run("DELETE FROM words");
    db.run("DELETE FROM state");
  });
  await expectSameResults();
});

test.each<[string, () => Promise<void>]>([
  ["is truncated", async () => truncate(indexPath, Math.floor((await stat(indexPath)).size / 2))],
  ["is not a SQLite database", () => writeFile(indexPath, "not a database")],
  ["has an unsupported version", () => changeIndex((db) => db.run("PRAGMA user_version = 99"))],
  ["is missing the text table", () => changeIndex((db) => db.run("DROP TABLE text"))],
  // On Windows, chmod(0) leaves the index readable.
  ["has been set to mode 000", () => chmod(indexPath, 0)],
  ["is missing", () => rm(indexPath)],
])("matches a direct search when the index %s", async (_problem, breakIndex) => {
  await writeSample();
  await update();
  await breakIndex();
  await expectSameResults(["beans", "apple tree", "c++"]);
});

test("ignores uncommitted changes during an index update", async () => {
  await writeSample();
  await update();
  const db = new Database(indexPath, { readwrite: true });
  db.run("BEGIN IMMEDIATE");
  db.run("DELETE FROM files");
  await expectSameResults(["beans", "button"]);
  db.run("ROLLBACK");
  db.close();
});

test.if(process.platform !== "win32")(
  "returns the same results if the index disappears mid-search",
  async () => {
    await writeSample();
    await update();
    const direct = await search("beans");
    const searches = Array.from({ length: 10 }, () => search("beans", indexPath));
    for (const ending of ["", "-wal", "-shm"]) await rm(`${indexPath}${ending}`);
    for (const found of await Promise.all(searches)) expect(found).toEqual(direct);
  },
);

test("ignores index rows for paths outside the Nest", async () => {
  await writeSample();
  await writeFile(join(home, "outside.md"), "walnut");
  await update();
  await changeIndex((db) => {
    db.run("INSERT INTO files (path, stamp, length) VALUES ('../../outside.md', '6:1', 6)");
    db.run("INSERT INTO text (rowid, body) SELECT max(id), 'walnut' FROM files");
    db.run("INSERT INTO words VALUES ('walnut')");
  });
  expect(existsSync(join(nest, "../../outside.md"))).toBe(true);
  expect(await paths("walnut")).toEqual([]);
});

test("search uses the index only when it can identify the Nest", async () => {
  await writeSample();
  await update();
  // Only the index has this word.
  await changeIndex((db) => {
    db.run("INSERT OR REPLACE INTO text (rowid, body) SELECT id, 'walnut' FROM files LIMIT 1");
    db.run("INSERT INTO words VALUES ('walnut')");
  });
  const context = { folder: nest, nestRoot: nest, homePath: home };
  const count = async () => (await runAction(searchAction, { query: "walnut" }, context)).count;
  expect(await count()).toBe(0);
  const nests = [{ id: NEST_ID, slug: "sample", path: "nests/sample" }];
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests }));
  expect(await count()).toBe(1);
});

test("puts the best match first within each rank", async () => {
  await write("a.md", `beans ${"and other words ".repeat(50)}`);
  await write("b.md", "beans, beans and beans");
  await write("c.md", "---\ntags: beans\n---\nWords and other words.");
  await update();
  for (const index of [undefined, indexPath]) {
    const { items } = await search("beans", index);
    expect(items.map(({ path }) => path)).toEqual(["b.md", "c.md", "a.md"]);
  }
});

test("returns no matches when canceled before the index lookup", async () => {
  await writeSample();
  await update();
  const cancel = new AbortController();
  const git = {
    ...NO_REPOSITORY,
    findRepositoryRoot: async () => {
      cancel.abort();
      return null;
    },
  };
  const options = { inNest: true, hidden: FOLDER_HIDDEN_RULES, maxResults: 100, indexPath };
  const { signal } = cancel;
  expect(await searchRanked(nest, "beans", { ...options, git, signal })).toMatchObject({
    count: 0,
    cutBy: "signal",
  });
});

test("keeps matches from the first batch when canceled during the next", async () => {
  for (let index = 0; index < 250; index += 1) await write(`${index}.txt`, "beans");
  await update();
  const cancel = new AbortController();
  // Cancel on file 201, after the search has recorded the first 200 matches.
  const describe = spyOn(nodeFileSystem, "describe").mockImplementation(async (path) => {
    if (describe.mock.calls.length > 200) cancel.abort();
    return describeFile(path);
  });
  const options = { inNest: true, hidden: FOLDER_HIDDEN_RULES, maxResults: 100, indexPath };
  try {
    const { signal } = cancel;
    const found = await searchRanked(nest, "beans", { ...options, git: NO_REPOSITORY, signal });
    expect(found).toMatchObject({ count: 200, cutBy: "signal" });
  } finally {
    describe.mockRestore();
  }
});

test("matches direct search rankings with binary files and repeated word parts", async () => {
  for (let index = 0; index < 40; index += 1) await write(`${index}.dat`, "\0binary");
  await write("long.md", `row row ${"and other words ".repeat(20)}`);
  await write("short.md", "row, words");
  await write("parts.ts", "rowToRow rowToRow rowToRow");
  await write("whole.ts", "row row row row and words");
  await update();
  await expectSameResults(["row", "words", "row words"]);
});

test("repository search returns the same results with and without the index", async () => {
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
  const folder = join(home, "repos", "shop");
  await mkdir(folder, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: folder });
  const texts = { ...SAMPLE, ".gitignore": "ignored.md\n", "ignored.md": "beans" };
  for (const [name, text] of Object.entries(texts)) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), text);
    writtenAt += 1;
    await utimes(join(folder, name), writtenAt, writtenAt);
  }
  // Repository search treats frontmatter as body text.
  const queries = ["beans", "apple tree", "title", "nido.page.v1", "ai", "c++"];
  const answers = () =>
    Promise.all(
      queries.map((query) => runAction(searchAction, { query }, { folder, homePath: home })),
    );
  const direct = await answers();
  for await (const { result } of updateWordIndexes(home, ONLY_REPOSITORIES)) {
    expect(result).toBe("current");
  }
  expect(await answers()).toEqual(direct);

  indexPath = wordIndexPath(home, await repositoryIndexId(folder));
  await changeIndex((db) => {
    db.run(
      "INSERT OR REPLACE INTO text (rowid, body) SELECT id, 'walnut' FROM files WHERE path = 'empty.md'",
    );
    db.run("INSERT INTO words VALUES ('walnut')");
  });
  const { items } = await runAction(searchAction, { query: "walnut" }, { folder, homePath: home });
  expect(items.map(({ path }) => path)).toEqual(["empty.md"]);
});

/** Include partial words, punctuation, skipped frontmatter, several scripts and short queries. */
const TEXTS = [
  "ggleBu",
  "return total(cart) +",
  "ount_al",
  "sesión de",
  "schema: nido.page",
  "itle: El jar",
  "год нач",
  "東京都の",
  "λόγος",
  "set in",
  "bean\ud835",
  "ai",
  "missing",
];

const textAnswer = (text: string, input: object, homePath?: string) =>
  runAction(searchTextAction, { text, ...input }, { folder: nest, homePath, nestRoot: nest });

test.each<[string, object, string[]?]>([
  ["items", {}],
  ["exact case", { caseSensitive: true }],
  ["files", { files: { folder: "." }, before: 1 }],
  ["files in a subfolder", { files: { folder: "tasks" } }],
  ["included files", { files: { folder: ".", include: ["**/page.md"] }, maxFiles: 1 }],
  ["regular expressions", { regex: true }, ["bean|total"]],
])(
  "text search returns the same results for %s with and without the index",
  async (_kind, input, texts = TEXTS) => {
    await registerNest();
    await writeSample();
    await write("sample.txt", "\0binary");
    await write("photo.png", "\0beans");
    await write("text.png", "schema: nido.page");
    await update();
    const answers = (homePath?: string) =>
      Promise.all(texts.map((text) => textAnswer(text, input, homePath)));
    expect(await answers(home)).toEqual(await answers());
  },
);

test("text search skips files the index rules out but reads new and changed files", async () => {
  await registerNest();
  await writeSample();
  await update();
  const beansIn = async () => {
    const { files } = await textAnswer("beans", { files: { folder: "." } }, home);
    return files.map(({ path }) => path);
  };
  expect(await beansIn()).toEqual(["garden/page.md"]);
  // Remove only the index entry. Reading the file would still find "beans".
  await changeIndex((db) => {
    db.run("DELETE FROM text WHERE rowid = (SELECT id FROM files WHERE path = 'garden/page.md')");
  });
  expect(await beansIn()).toEqual([]);
  await write("garden/page.md", "more beans");
  await write("added.md", "beans");
  expect(await beansIn()).toEqual(["added.md", "garden/page.md"]);
});

test("text search still reports unreadable files after indexing", async () => {
  await registerNest();
  await writeSample();
  await update();
  await chmod(join(nest, "notes.md"), 0);
  const input = { files: { folder: "." } };
  expect(await textAnswer("beans", input, home)).toEqual(await textAnswer("beans", input));
});

test("text and word searches find matches past SQLite's 32,768-byte limit per word", async () => {
  await registerNest();
  await write("contract.json", `{"code": "${"60a0".repeat(10_000)}deadbeefcafe"}\n`);
  await write("long.txt", `${"漢字".repeat(5500)}京都駅前\n`);
  await write("short.txt", "deadbeefcafe\n");
  await update();
  await expectSameResults(["beefcafe", "京都駅前"]);
  for (const [text, found] of [
    ["beefcafe", ["contract.json", "short.txt"]],
    ["京都駅前", ["long.txt"]],
  ] as const) {
    const { files } = await textAnswer(text, { files: { folder: "." } }, home);
    expect(files.map(({ path }) => path)).toEqual([...found]);
    expect(await paths(text)).toEqual([...found]);
  }
});

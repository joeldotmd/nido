import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { canLockFolders } from "../testing/index.js";
import { findFiles } from "./file-search.js";
import { FOLDER_HIDDEN_RULES } from "./item-search.js";
import { searchText } from "./text-search.js";

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-file-search-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(paths: string[]): Promise<void> {
  for (const path of paths) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), "beans");
  }
}

const limits = { hidden: FOLDER_HIDDEN_RULES, maxResults: 10 };

test("excludes folders and their contents from the entry limit", async () => {
  await write([...Array.from({ length: 20 }, (_, index) => `data/${index}.ts`), "src/cart.ts"]);
  const query = { pattern: "*.ts", exclude: ["data"], caseSensitive: false };
  expect(await findFiles(root, ".", query, { ...limits, maxEntries: 5 })).toEqual({
    status: "found",
    files: [{ path: "src/cart.ts", size: 5 }],
    unreadableFolders: 0,
    cutBy: null,
  });
  const files = { folder: ".", hidden: FOLDER_HIDDEN_RULES, maxEntries: 5 };
  const search = searchText(root, files, { text: "beans" }, { exclude: ["data"] });
  if (search.status !== "ready") throw new Error("The search didn't start.");
  expect(await Array.fromAsync(search.results)).toMatchObject([
    { path: "src/cart.ts" },
    { kind: "summary", cutBy: [] },
  ]);
});

test.skipIf(!canLockFolders)("returns a null size when access is denied", async () => {
  await write(["names/a.txt", "b.txt"]);
  await chmod(join(root, "names"), 0o444);
  const query = { pattern: "**", caseSensitive: false };
  const found = await findFiles(root, ".", query, limits);
  await chmod(join(root, "names"), 0o755);
  expect(found).toMatchObject({
    files: [
      { path: "b.txt", size: 5 },
      { path: "names/a.txt", size: null },
    ],
  });
});

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { excludedPages, listExcludedPages, measureFirstVersion } from "./current-files.js";
import { saveNestHistory, type SaveProgress } from "./save-nest.js";
import {
  createTestHome,
  createTestNest,
  removeFolder,
  tempFolder,
  testDevice,
  testGitRunner,
  writeTestFile,
} from "./test-helpers.js";
import { parseVersionHistorySettings } from "./version-history-settings.js";
import { openVersioning } from "./versioning-context.js";

const versionHistory = {
  deviceOnlyFolders: ["private"],
  repositories: { "code/site": "save-files" },
};
const { settings } = parseVersionHistorySettings(versionHistory);

let root: string;
let home: string;
let nest: string;

beforeEach(async () => {
  root = await tempFolder("current-files");
  home = await createTestHome(root);
  nest = (await createTestNest(home, "personal", versionHistory)).root;
});
afterEach(() => removeFolder(root));

test("both agree with the save, for its files and for the Pages it leaves out", async () => {
  const files = {
    ".gitignore": "/drafts/\nold*.md\n*.log\n",
    "drafts/one.md": "1",
    "drafts/deep/page.md": "1",
    "drafts/table.csv": "1",
    "notes/old plan.md": "1",
    "notes/.gitignore": "*\n!.gitignore\n!kept.md\n",
    "notes/gone.md": "1",
    "notes/kept.md": "kept",
    "private/diary.md": "mine",
    "code/site/.gitignore": "dist/\n",
    "code/site/dist/readme.MD": "1",
    "code/site/index.html": "page",
    "code/other/ignored.md": "1",
    "code/other/.gitignore": "*.md\n",
    "node_modules/tool/.gitignore": "*.md\n",
    "node_modules/tool/readme.md": "1",
  };
  for (const [path, text] of Object.entries(files)) await writeTestFile(nest, path, text);
  const git = await testGitRunner();
  for (const folder of ["code/site", "code/other"]) {
    await git.run(["init", "-q", "--template=", join(nest, ...folder.split("/"))]);
  }

  // A Home without the folder for histories, as for an account that can't open it.
  const excluded = await listExcludedPages(nest, settings);
  expect([...excluded]).toEqual([
    [".gitignore", ["drafts/deep/page.md", "drafts/one.md"]],
    ["code/site/.gitignore", ["code/site/dist/readme.MD"]],
    ["notes/.gitignore", ["notes/gone.md", "notes/old plan.md"]],
  ]);
  const measured = await measureFirstVersion(nest, settings);

  const context = await openVersioning(home, { device: testDevice() });
  const progress: SaveProgress[] = [];
  const result = await saveNestHistory(context, {
    nestRoot: nest,
    reason: "manual",
    onProgress: (step) => progress.push(step),
  });
  if (result.status !== "done") throw new Error(result.status);
  expect(excludedPages(result.skipped).sort()).toEqual([...excluded.values()].flat().sort());

  const { files: count, bytes } = measured;
  const totals = { totalFiles: count, totalBytes: bytes };
  expect(count).toBeGreaterThan(5);
  // The main history first, then the private files.
  expect(progress).toHaveLength(3);
  expect(progress[0]).toEqual({ files: 0, bytes: 0, ...totals });
  expect(progress[2]).toEqual({ files: count, bytes, ...totals });
});

test("no Pages are listed without a `.gitignore`, or while those files don't count", async () => {
  await writeTestFile(nest, "a.md", "1");
  await mkdir(join(nest, "private"));
  expect((await listExcludedPages(nest, settings)).size).toBe(0);
  await writeTestFile(nest, ".gitignore", "*.md\n");
  expect((await listExcludedPages(nest, { ...settings, excludeGitIgnored: false })).size).toBe(0);
});

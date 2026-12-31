import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createNidoPageDocument } from "../../content/page-metadata.js";
import { createId } from "../../utils/id.js";
import { saveNestHistory } from "../save-nest.js";
import {
  createTestHome,
  createTestNest,
  removeFolder,
  tempFolder,
  testDevice,
  writeTestFile,
} from "../test-helpers.js";
import { openVersioning, type VersioningContext } from "../versioning-context.js";
import { listDifferentFiles } from "./different-files.js";
import type { FoundVersion } from "./saved-content.js";
import { readNestVersions } from "./version-lookup.js";

// Each save starts about 20 Git processes, which can take seconds on a busy computer or Windows.
setDefaultTimeout(120_000);

let root: string;
let nest: { root: string; id: string };
let context: VersioningContext;
let minute: number;

beforeEach(async () => {
  root = await tempFolder("different-files");
  const home = await createTestHome(root);
  minute = 0;
  context = await openVersioning(home, {
    device: testDevice(),
    now: () => new Date(Date.UTC(2026, 10, 10, 9, minute)),
    freeBytes: async () => null,
  });
  nest = await createTestNest(home, "Personal");
});
afterEach(() => removeFolder(root));

const inNest = (path: string) => join(nest.root, ...path.split("/"));
const write = (path: string, content: string) => writeTestFile(nest.root, path, content);
async function move(from: string, to: string): Promise<void> {
  await mkdir(dirname(inNest(to)), { recursive: true });
  await rename(inNest(from), inNest(to));
}
async function save(): Promise<void> {
  minute += 1;
  const result = await saveNestHistory(context, { nestRoot: nest.root, reason: "manual" });
  expect(result.status).toBe("done");
}
const useDeviceOnly = (...deviceOnlyFolders: string[]) =>
  write(
    ".nido/nest.json",
    JSON.stringify({
      version: 1,
      id: nest.id,
      displayName: "Personal",
      purpose: "personal",
      versionHistory: { deviceOnlyFolders },
    }),
  );

/** What differs between two saves, by their minute, without Nido's own files. */
async function between(older: number, newer: number, history: FoundVersion["history"] = "main") {
  const versions = await readNestVersions(context, nest.id);
  const at = (wanted: number): FoundVersion => {
    const version = versions[history].find(({ time }) => Number(time.slice(14, 16)) === wanted);
    if (!version) throw new Error(`Save ${wanted} has no version`);
    return { version, history };
  };
  const files = await listDifferentFiles(context, nest.id, versions, at(older), at(newer));
  return files.flatMap(({ before, after }) => {
    const paths = [before, after].map((file) => (file ? `${file.history} ${file.path}` : "none"));
    return paths.some((path) => path.includes(".nido/")) ? [] : [paths.join(" → ")];
  });
}

test("finds what differs in both histories, also what other versions changed", async () => {
  await useDeviceOnly("Journal");
  await write("same.txt", "same");
  await write("back.txt", "one");
  await write("changed.txt", "one");
  await write("deleted.txt", "deleted");
  await write("Journal/day.txt", "one");
  await save();
  await write("back.txt", "two");
  await write("changed.txt", "two");
  await write("Journal/day.txt", "two");
  await rm(inNest("deleted.txt"));
  await save();
  await write("back.txt", "one");
  await write("added.txt", "added");
  await save();

  const all = [
    "device-only Journal/day.txt → device-only Journal/day.txt",
    "none → main added.txt",
    "main changed.txt → main changed.txt",
    "main deleted.txt → none",
  ];
  expect(await between(1, 3)).toEqual(all);
  expect(await between(3, 3)).toEqual([]);
  // Named by its device-only version, a save is the same.
  expect(await between(1, 2, "device-only")).toEqual([
    "device-only Journal/day.txt → device-only Journal/day.txt",
    "main back.txt → main back.txt",
    "main changed.txt → main changed.txt",
    "main deleted.txt → none",
  ]);
});

test("an ID or equal content proves a move, and a change of history alone is no difference", async () => {
  const id = createId();
  const page = (text: string) => createNidoPageDocument(id, `\n${text}\n`);
  await write("Page.md", page("One"));
  await write("equal.txt", "equal content");
  await write("unsure.txt", "a long line\nthat stays\nthe same\n");
  await write("Journal/day.txt", "day");
  await save();
  await useDeviceOnly("Journal");
  await move("Page.md", "Plans/New.md");
  await write("Plans/New.md", page("Two"));
  await move("equal.txt", "Journal/equal.txt");
  await move("unsure.txt", "moved.txt");
  await write("moved.txt", "a long line\nthat stays\nthe same\nand more\n");
  await save();
  expect(await between(1, 2)).toEqual([
    "main equal.txt → device-only Journal/equal.txt",
    "main Page.md → main Plans/New.md",
    "none → main moved.txt",
    "main unsure.txt → none",
  ]);
});

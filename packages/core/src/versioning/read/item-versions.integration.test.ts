import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, rename, rm, symlink } from "node:fs/promises";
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
import { compareFiles, currentFileToCompare, savedFileToCompare } from "./compare-versions.js";
import { listDeletedItems } from "./deleted-items.js";
import { findItemVersions, type ItemQuery } from "./item-versions.js";
import { fileInVersion, findVersions, readSavedContent } from "./saved-content.js";
import { readNestVersions } from "./version-lookup.js";

// Each save starts about 20 Git processes, which can take seconds on a busy computer or Windows.
setDefaultTimeout(120_000);

let root: string;
let nest: { root: string; id: string };
let context: VersioningContext;
let minute: number;

beforeEach(async () => {
  root = await tempFolder("item-versions");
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

const write = (path: string, content: string | Uint8Array) =>
  writeTestFile(nest.root, path, content);

async function move(from: string, to: string): Promise<void> {
  const target = join(nest.root, ...to.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await rename(join(nest.root, ...from.split("/")), target);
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

const versions = () => readNestVersions(context, nest.id);

async function told(query: ItemQuery): Promise<string[]> {
  const found = findItemVersions(await versions(), query);
  if (found?.kind !== "file") throw new Error(`Not a file: ${found?.kind}`);
  return found.versions.map(({ version, history, file }) => {
    const from = file.from === undefined ? "" : ` from ${file.from}`;
    return `${Number(version.time.slice(14, 16))} ${history} ${file.what} ${file.path}${from}`;
  });
}

test("follows items between both histories, as real saves write them", async () => {
  const id = createId();
  const page = (text: string) => createNidoPageDocument(id, `\n${text}\n`);
  await write("Journal/day.md", page("One"));
  await write("Journal/list.txt", "milk");
  await write("loose.txt", "loose");
  await write("plan.txt", "plan");
  await save();

  await useDeviceOnly("Journal");
  await move("loose.txt", "Journal/kept.txt");
  await move("plan.txt", "Plan.txt");
  await save();
  await write("Journal/day.md", page("Two"));
  await rm(join(nest.root, "Journal", "list.txt"));
  await save();
  expect(await told({ id })).toEqual([
    "3 device-only changed Journal/day.md",
    "2 device-only changed Journal/day.md",
    "1 main added Journal/day.md",
  ]);
  expect(await told({ path: "loose.txt" })).toEqual([
    "2 device-only changed Journal/kept.txt from loose.txt",
    "1 main added loose.txt",
  ]);
  expect(await told({ path: "plan.txt" })).toEqual([
    "2 main changed Plan.txt from plan.txt",
    "1 main added plan.txt",
  ]);
  const deleted = listDeletedItems(await versions());
  expect(deleted).toMatchObject([{ path: "Journal/list.txt", history: "device-only" }]);

  await useDeviceOnly();
  await save();
  await write("Journal/day.md", page("Three"));
  await save();
  expect(await told({ id })).toEqual([
    "5 main changed Journal/day.md",
    "4 main changed Journal/day.md",
    "3 device-only changed Journal/day.md",
    "2 device-only changed Journal/day.md",
    "1 main added Journal/day.md",
  ]);
  expect(listDeletedItems(await versions())).toHaveLength(1);
});

test("reads and compares files as they were", async () => {
  await write("a.txt", "one\ntwo\n");
  await write("photo.bin", new Uint8Array([1, 0, 2]));
  await write("large.txt", "x".repeat(1024 ** 2 + 1));
  await save();
  await write("b.txt", "b");
  await save();

  const all = await versions();
  const [found] = findVersions(all, all.main[1]?.id.slice(0, 8).toUpperCase() ?? "");
  if (!found) throw new Error("The version wasn't found");
  expect(found.version.id).toBe(all.main[1]?.id ?? "");
  expect(findVersions(all, "abc")).toEqual([]);
  expect(findVersions(all, "--all")).toEqual([]);
  expect(fileInVersion(all, found, "never.txt")).toBeNull();
  const saved = (path: string) => {
    // The first version wrote it, and the second one still has it.
    const file = fileInVersion(all, found, path);
    if (!file) throw new Error(`${path} isn't in the version`);
    return file;
  };
  const read = (path: string, maxBytes: number) =>
    readSavedContent(context, nest.id, "main", saved(path), maxBytes);
  expect(await read("a.txt", 8)).toEqual({ kind: "content", bytes: Buffer.from("one\ntwo\n") });
  expect(await read("a.txt", 7)).toEqual({ kind: "too-large", size: 8 });

  const compare = async (path: string) =>
    compareFiles(
      savedFileToCompare(context, nest.id, "main", saved(path)),
      await currentFileToCompare(nest.root, path),
    );
  for (const path of ["a.txt", "photo.bin", "large.txt"]) {
    expect(await compare(path)).toEqual({ kind: "same" });
  }
  await write("a.txt", "one\r\n2\n");
  await write("photo.bin", new Uint8Array([1, 0, 2, 3]));
  await write("large.txt", "y".repeat(1024 ** 2 + 2));
  expect(await compare("a.txt")).toEqual({
    kind: "text",
    lines: [
      { text: "one\ntwo\n", change: "removed" },
      { text: "one\r\n2\n", change: "added" },
    ],
  });
  expect(await compare("photo.bin")).toEqual({ kind: "sizes", before: 3, after: 4 });
  expect(await compare("large.txt")).toEqual({
    kind: "sizes",
    before: 1024 ** 2 + 1,
    after: 1024 ** 2 + 2,
  });
  await rm(join(nest.root, "a.txt"));
  expect(await compare("a.txt")).toEqual({
    kind: "text",
    lines: [{ text: "one\ntwo\n", change: "removed" }],
  });
  // A folder of the path is a file by now.
  expect(await currentFileToCompare(nest.root, "photo.bin/a.txt")).toBeNull();
  await expect(currentFileToCompare(nest.root, "../outside.txt")).rejects.toThrow();
});

test.skipIf(process.platform === "win32")("a link counts as the path it points to", async () => {
  await write("a.txt", "one");
  await symlink("a.txt", join(nest.root, "link"));
  await save();
  const all = await versions();
  const file = all.main[0]?.files.find(({ path }) => path === "link");
  expect(file?.link).toBe(true);
  expect((await currentFileToCompare(nest.root, "link"))?.object).toBe(file?.object);
});

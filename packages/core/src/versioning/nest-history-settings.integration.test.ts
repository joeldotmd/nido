import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, readdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { turnNestHistory } from "./nest-history-settings.js";
import {
  createTestHome,
  createTestNest,
  rejection,
  removeFolder,
  tempFolder,
} from "./test-helpers.js";
import { HISTORY_OFF_MODE, HISTORY_ON_MODE } from "./version-history-settings.js";

let root: string;
let nest: string;
const file = () => join(nest, ".nido", "nest.json");
const text = () => readFile(file(), "utf8");

beforeEach(async () => {
  root = await tempFolder("nest-history-settings");
  nest = (await createTestNest(await createTestHome(root), "personal")).root;
});
afterEach(() => removeFolder(root));

/** Writes `nest.json` with these lines between its own first and last ones. */
async function useLines(...lines: string[]): Promise<string> {
  const id = String(Object(JSON.parse(await text())).id);
  const own = [`  "purpose": "personal",`, `  "id": "${id}",`, `  "displayName": "Personal",`];
  const all = ["{", ...own, ...lines, `  "version": 1`, "}", ""].join("\n");
  await writeFile(file(), all);
  return all;
}

test("only the mode changes, and everything else stays as it was written", async () => {
  const before = await useLines(
    `  "later": { "b": 1, "a": [1,2] },`,
    `  "versionHistory": {`,
    `    "warningLimitGB": 8,`,
    `    "mode": "${HISTORY_OFF_MODE}",`,
    `    "unknown": true`,
    `  },`,
  );
  await turnNestHistory(nest, "on");
  const on = before.replace(`"mode": "${HISTORY_OFF_MODE}"`, `"mode": "${HISTORY_ON_MODE}"`);
  expect(await text()).toBe(on);
  await turnNestHistory(nest, "off");
  expect(await text()).toBe(before);
  expect(await readdir(join(nest, ".nido"))).toEqual(["nest.json"]);
});

test("a Nest without the setting gets it, with the file's own line endings", async () => {
  const before = (await useLines()).replaceAll("\n", "\r\n");
  await writeFile(file(), before);
  await turnNestHistory(nest, "on");
  const after = await text();
  expect(after.replaceAll("\r\n", "")).not.toContain("\n");
  expect(Object(JSON.parse(after)).versionHistory).toEqual({ mode: HISTORY_ON_MODE });
  expect(Object.keys(JSON.parse(after)).slice(0, 4)).toEqual([
    "purpose",
    "id",
    "displayName",
    "version",
  ]);
});

test.each([
  [
    "in a longer setting",
    [
      `  "versionHistory": {`,
      `    "deviceOnlyFolders": ["journal", "health"],`,
      `    "excludePatterns": ["*.mp4"]`,
      `  },`,
    ],
  ],
  ["in a setting on one line", [`  "versionHistory": { "excludePatterns": ["*.mp4"] },`]],
  ["in an empty setting", [`  "versionHistory": {},`]],
  ["beside another entry on one line", [`  "later": { "b": 1, "a": [1,2] },`]],
])("adding the mode keeps the other lines: %s", async (_, lines) => {
  const before = await useLines(...lines);
  await turnNestHistory(nest, "on");
  const after = await text();
  expect(JSON.parse(after)).toMatchObject({ versionHistory: { mode: HISTORY_ON_MODE } });
  for (const entry of [`["journal", "health"]`, `["*.mp4"]`, `{ "b": 1, "a": [1,2] }`]) {
    if (before.includes(entry)) expect(after).toContain(entry);
  }
});

test("a file in another encoding stays as it is", async () => {
  const written = (await useLines()).replace("Personal", "Café");
  const before = Buffer.from(written, "latin1");
  await writeFile(file(), before);
  expect(await rejection(turnNestHistory(nest, "on"))).toMatchObject({ code: "invalid" });
  expect(await readFile(file())).toEqual(before);
});

test("another program's change in between is kept", async () => {
  let isFirst = true;
  const fs = {
    ...nodeFileSystem,
    async writeTextExclusive(path: string, content: string, mode?: number) {
      await nodeFileSystem.writeTextExclusive(path, content, mode);
      if (!isFirst) return;
      isFirst = false;
      await useLines(`  "later": true,`);
    },
  };
  await turnNestHistory(nest, "on", fs);
  expect(JSON.parse(await text())).toMatchObject({
    later: true,
    versionHistory: { mode: HISTORY_ON_MODE },
  });
});

test.each(["[]", '"nido"', "{", '{ "version": 1 }'])(
  "a file it can't safely change stays: %s",
  async (value) => {
    const isWholeFile = value.startsWith("{");
    const before = isWholeFile ? value : await useLines(`  "versionHistory": ${value},`);
    await writeFile(file(), before);
    expect(await rejection(turnNestHistory(nest, "on"))).toMatchObject({ code: "invalid" });
    expect(await text()).toBe(before);
  },
);

test.skipIf(process.platform === "win32")("a link isn't followed or replaced", async () => {
  const target = join(root, "elsewhere.json");
  await rename(file(), target);
  await symlink(target, file());
  const before = await readFile(target, "utf8");
  expect(await rejection(turnNestHistory(nest, "on"))).toMatchObject({ code: "invalid" });
  expect(await readFile(target, "utf8")).toBe(before);
});

test("a read-only file stays as it is", async () => {
  await chmod(file(), 0o444);
  const before = await text();
  expect(await rejection(turnNestHistory(nest, "on"))).toMatchObject({ code: "denied" });
  expect(await text()).toBe(before);
  await chmod(file(), 0o644);
});

test.skipIf(!canLockFolders)("an account that may not write in the folder is told so", async () => {
  await chmod(join(nest, ".nido"), 0o555);
  try {
    expect(await rejection(turnNestHistory(nest, "on"))).toMatchObject({ code: "denied" });
  } finally {
    await chmod(join(nest, ".nido"), 0o755);
  }
});

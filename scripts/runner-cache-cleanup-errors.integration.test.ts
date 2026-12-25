import { afterEach, expect, mock, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// On Windows, a rename or delete fails with EBUSY, EPERM or EACCES while another process or
// antivirus has a file open. Cleanup must log the error and continue without failing the job.
// `rename` fails like that while `failWith` is set, `rm` deletes one file and then fails while
// `rmFailWith` is set, and `readdir` fails with EACCES for the folder named `unreadable`.
let failWith: string | undefined;
let rmFailWith: string | undefined;
// `windowsRenames` simulates Windows renaming open handles. If both jobs open the folder before
// either renames it, both succeed. The second moves it again from the first job's destination.
let windowsRenames = false;
const movedTo = new Map<string, string>();
const opening = new Map<string, { arrived: () => void; renamed: Promise<void> }>();
const realReaddir = fs.readdir;
const realRename = fs.rename;
const realRm = fs.rm;
const busy = (code: string) => Object.assign(new Error(`${code}: resource busy`), { code });
mock.module("node:fs/promises", () => ({
  ...fs,
  rename: async (from: string, to: string) => {
    if (failWith) throw busy(failWith);
    if (!windowsRenames) return realRename(from, to);
    if (!existsSync(from))
      throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
    // Both jobs open the folder before either renames it. The first waits up to 50ms for the
    // other to open it too, then renames it. The other renames its handle after that: the folder
    // wherever the first one moved it.
    const first = opening.get(from);
    if (first) {
      first.arrived();
      await first.renamed;
      await realRename(movedTo.get(from) ?? from, to);
    } else {
      let renamed = () => {};
      const entry = { arrived: () => {}, renamed: new Promise<void>((done) => (renamed = done)) };
      opening.set(from, entry);
      await new Promise<void>((resolve) => {
        entry.arrived = resolve;
        setTimeout(resolve, 50);
      });
      try {
        await realRename(from, to);
      } finally {
        renamed();
      }
    }
    movedTo.set(from, to);
  },
  rm: async (target: string, options?: Parameters<typeof fs.rm>[1]) => {
    if (!rmFailWith) return realRm(target, options);
    const entries = await realReaddir(target, { recursive: true, withFileTypes: true });
    const file = entries.find((entry) => entry.isFile());
    if (file) await realRm(path.join(file.parentPath, file.name));
    throw busy(rmFailWith);
  },
  readdir: async (target: string, options?: Parameters<typeof fs.readdir>[1]) => {
    if (path.basename(target) === "unreadable") {
      throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    }
    return realReaddir(target, options as undefined);
  },
}));
const { bunCacheFor, folderSize } = await import("./runner-cache-cleanup.js");

const folders: string[] = [];

afterEach(() => {
  failWith = undefined;
  rmFailWith = undefined;
  windowsRenames = false;
  movedTo.clear();
  opening.clear();
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

const hour = 3_600_000;
const now = 1_800_000_000_000;

for (const code of ["EBUSY", "EPERM", "EACCES"]) {
  test(`a removal failing with ${code} is logged, and the next job removes it`, async () => {
    const root = mkdtempSync(path.join(tmpdir(), "runner-cache-errors-"));
    folders.push(root);
    mkdirSync(path.join(root, "bun-100"));
    mkdirSync(path.join(root, `bun-${now - 2 * hour}`));
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    const limits = { limitBytes: 1e9, replacedMs: hour };

    failWith = code;
    const folder = await bunCacheFor(root, limits, log, now);
    expect(path.basename(folder)).toBe(`bun-${now - 2 * hour}`);
    expect(lines[0]).toBe(`Unable to remove bun-100: ${code}: resource busy`);
    expect(existsSync(path.join(root, "bun-100"))).toBe(true);
    // The claim is dropped, so the next job can try again right away.
    expect(existsSync(path.join(root, "removing-bun-100"))).toBe(false);

    failWith = undefined;
    await bunCacheFor(root, limits, log, now);
    expect(existsSync(path.join(root, "bun-100"))).toBe(false);
  });
}

// The rename works, but the delete stops halfway: the half-deleted `removing-*` folder must not
// stay forever.
test("a removal whose delete stops halfway is finished by the next job", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "runner-cache-errors-"));
  folders.push(root);
  for (const name of ["a@1.0.0@@@1", "b@1.0.0@@@1"]) {
    mkdirSync(path.join(root, "bun-100", name), { recursive: true });
    writeFileSync(path.join(root, "bun-100", name, "index.js"), "x");
  }
  mkdirSync(path.join(root, `bun-${now - 2 * hour}`));
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const limits = { limitBytes: 1e9, replacedMs: hour };

  rmFailWith = "EBUSY";
  await bunCacheFor(root, limits, log, now);
  const leftover = "removing-bun-100";
  expect(lines[0]).toBe(
    "Unable to finish removing bun-100, a later job finishes it: EBUSY: resource busy",
  );
  expect(readdirSync(path.join(root, leftover, "bun-100"))).toHaveLength(2);

  // Until it's been left alone for the grace period, it could be another job's removal in progress.
  rmFailWith = undefined;
  const touched = new Date(now - 1_000);
  utimesSync(path.join(root, leftover), touched, touched);
  await bunCacheFor(root, limits, log, now);
  expect(existsSync(path.join(root, leftover))).toBe(true);

  const untouched = new Date(now - hour - 1);
  utimesSync(path.join(root, leftover), untouched, untouched);
  const folder = await bunCacheFor(root, limits, log, now);
  expect(path.basename(folder)).toBe(`bun-${now - 2 * hour}`);
  expect(lines.at(-2)).toBe(`Removed ${leftover}, left over from an earlier cleanup.`);
  expect(readdirSync(root)).toEqual([`bun-${now - 2 * hour}`]);
});

// Counting an unreadable folder as 0 bytes would undercount, and the cache would never rotate.
test("a size check that fails keeps the newest generation and says why", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "runner-cache-errors-"));
  folders.push(root);
  mkdirSync(path.join(root, "bun-100", "unreadable"), { recursive: true });
  await expect(folderSize(path.join(root, "bun-100"))).rejects.toThrow("EACCES");
  const lines: [string, string | undefined][] = [];
  const folder = await bunCacheFor(root, { limitBytes: 1, replacedMs: hour }, (line, level) =>
    lines.push([line, level]),
  );
  // The job keeps installing into the generation it already has...
  expect(folder).toBe(path.join(root, "bun-100"));
  // ...without starting a new one, even though the limit is 1 byte...
  expect(readdirSync(root)).toEqual(["bun-100"]);
  // ...and warns, with the error.
  expect(lines).toEqual([
    [
      "Unable to measure the Bun cache bun-100, so it stays in use: EACCES: permission denied",
      "warning",
    ],
  ]);
});

// What failed on the Windows runner: both jobs logged "Removed bun-100".
test("with Windows renames, two jobs removing the same generation remove it once", async () => {
  // Use real time so the second job recognizes a newly created `removing-bun-100` even if it lists
  // the folder afterward. The fixed `now` is a year ahead and would make the job reclaim an
  // active removal as abandoned.
  const at = Date.now();
  const root = mkdtempSync(path.join(tmpdir(), "runner-cache-errors-"));
  folders.push(root);
  mkdirSync(path.join(root, "bun-100", "a@1.0.0@@@1"), { recursive: true });
  mkdirSync(path.join(root, `bun-${at - 2 * hour}`));
  const limits = { limitBytes: 1e9, replacedMs: hour };
  windowsRenames = true;
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  await Promise.all([bunCacheFor(root, limits, log, at), bunCacheFor(root, limits, log, at)]);
  expect(lines.filter((line) => line.startsWith("Removed bun-100"))).toHaveLength(1);
  expect(lines.some((line) => line.startsWith("Unable"))).toBe(false);
  expect(readdirSync(root)).toEqual([`bun-${at - 2 * hour}`]);
});

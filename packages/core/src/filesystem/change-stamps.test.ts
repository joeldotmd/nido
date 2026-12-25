import { describe, expect, test } from "bun:test";
import { basename, dirname, join } from "node:path";
import { createChangeStamps, type ChangeStampFileSystem } from "./change-stamps.js";
import type { FileSystemDetails } from "./filesystem.js";

const NOW = 1_000_000;
const FOLDER = join("home", "notes");
const NOTE = join(FOLDER, "note.md");

/** An in-memory folder whose entries were last modified a minute ago, and a clock. */
function fakeFolder() {
  let now = NOW;
  const entries = new Map<string, FileSystemDetails>([
    [FOLDER, { kind: "directory", mtimeNs: "1", mtimeMs: NOW - 60_000 }],
    [NOTE, { kind: "file", size: "7", mtimeNs: "1", mtimeMs: NOW - 60_000 }],
  ]);
  const fs: ChangeStampFileSystem = {
    async readdir(path) {
      return [...entries.keys()]
        .filter((entry) => dirname(entry) === path)
        .map((entry) => basename(entry));
    },
    async describe(path) {
      return entries.get(path) ?? null;
    },
  };
  const stamps = createChangeStamps({ fs, now: () => now });
  return { entries, fs, stamps, wait: (ms: number) => void (now += ms) };
}

describe("createChangeStamps", () => {
  test("drops a change that leaves the entry's kind, size and modified time alone", async () => {
    const { stamps } = fakeFolder();
    await stamps.seed(FOLDER);
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(false);
  });

  test("passes a change to the size or modified time", async () => {
    const { stamps, entries } = fakeFolder();
    await stamps.seed(FOLDER);
    entries.set(NOTE, { kind: "file", size: "8", mtimeNs: "1", mtimeMs: NOW - 60_000 });
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
    entries.set(NOTE, { kind: "file", size: "8", mtimeNs: "2", mtimeMs: NOW - 60_000 });
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
    // The stamp it last saw is the new one.
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(false);
  });

  test("passes a change after a stamp read too soon after its modified time to trust", async () => {
    const { stamps, entries } = fakeFolder();
    entries.set(NOTE, { kind: "file", size: "7", mtimeNs: "1", mtimeMs: NOW - 1_000 });
    await stamps.seed(FOLDER);
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
  });

  test("passes an event with no name, a name it hasn't seen, or a missing entry", async () => {
    const { stamps, entries } = fakeFolder();
    await stamps.seed(FOLDER);
    expect(await stamps.changed("change", FOLDER, null)).toBe(true);
    expect(await stamps.changed("change", FOLDER, "")).toBe(true);
    entries.set(join(FOLDER, "later.md"), { kind: "file", size: "1", mtimeNs: "1", mtimeMs: 0 });
    expect(await stamps.changed("change", FOLDER, "later.md")).toBe(true);
    entries.delete(NOTE);
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
  });

  test("passes a rename and forgets the name's stamp", async () => {
    const { stamps } = fakeFolder();
    await stamps.seed(FOLDER);
    expect(await stamps.changed("rename", FOLDER, "note.md")).toBe(true);
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
  });

  test("reads a change named after the watched folder as the folder's own", async () => {
    const { stamps } = fakeFolder();
    await stamps.seed(FOLDER);
    expect(await stamps.changed("change", FOLDER, "notes")).toBe(false);
  });

  test("tells whether an entry was a folder when last stamped", async () => {
    const { stamps, entries } = fakeFolder();
    const git = join(FOLDER, ".git");
    entries.set(git, { kind: "directory", mtimeNs: "1", mtimeMs: NOW - 60_000 });
    expect(stamps.wasFolder(FOLDER, ".git")).toBe(false);
    await stamps.seed(FOLDER);
    expect(stamps.wasFolder(FOLDER, ".git")).toBe(true);
    expect(stamps.wasFolder(FOLDER, "note.md")).toBe(false);
    expect(stamps.wasFolder(FOLDER, "missing")).toBe(false);
    // A rename forgets the stamp, so the name may belong to anything now.
    await stamps.changed("rename", FOLDER, ".git");
    expect(stamps.wasFolder(FOLDER, ".git")).toBe(false);
  });

  test("takes a name below the folder, as recursive watchers report", async () => {
    const { stamps } = fakeFolder();
    await stamps.seed(FOLDER);
    expect(await stamps.changed("change", "home", join("notes", "note.md"))).toBe(false);
  });

  test("seeds a large folder looking at no more than 32 entries at once", async () => {
    const { entries, fs } = fakeFolder();
    for (let index = 0; index < 100; index += 1) {
      entries.set(join(FOLDER, `${index}.md`), {
        kind: "file",
        size: "1",
        mtimeNs: "1",
        mtimeMs: NOW - 60_000,
      });
    }
    let looking = 0;
    let most = 0;
    const stamps = createChangeStamps({
      now: () => NOW,
      fs: {
        readdir: (path) => fs.readdir(path),
        async describe(path) {
          looking += 1;
          most = Math.max(most, looking);
          await Bun.sleep(0);
          looking -= 1;
          return fs.describe(path);
        },
      },
    });
    await stamps.seed(FOLDER);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(32);
    // Every entry got a stamp, so a change that leaves it alone is dropped.
    for (const path of entries.keys()) {
      if (path === FOLDER) continue;
      expect(await stamps.changed("change", FOLDER, basename(path))).toBe(false);
    }
  });

  test("keeps a stamp an event set before the seed, and forgets a folder's stamps", async () => {
    const { stamps, entries, wait } = fakeFolder();
    entries.set(NOTE, { kind: "file", size: "7", mtimeNs: "1", mtimeMs: NOW - 1_000 });
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
    wait(5_000);
    await stamps.seed(FOLDER);
    // The seed would have trusted it by now, but the event's stamp, read too soon, is kept.
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(false);
    stamps.forget(FOLDER);
    expect(await stamps.changed("change", FOLDER, "note.md")).toBe(true);
  });
});

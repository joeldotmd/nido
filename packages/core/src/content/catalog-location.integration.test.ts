import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { ensureCatalogLocation } from "./catalog-location.js";
import { acquireCatalogLock, loadCatalogIndex } from "./catalog-state.js";

let nestRoot = "";

beforeEach(async () => {
  nestRoot = await mkdtemp(join(tmpdir(), "nido-catalog-location-"));
  await mkdir(join(nestRoot, ".nido"));
});

afterEach(async () => {
  await rm(nestRoot, { recursive: true, force: true });
});

const oldDir = () => join(nestRoot, ".nido", "reconciliation");
const newDir = () => join(nestRoot, ".nido", "catalog");

function indexJson(path: string): string {
  return `${JSON.stringify({
    schema: "nido.reconciliation-index.v1",
    generatedAt: new Date().toISOString(),
    entries: [{ path, kind: "file", status: "present" }],
  })}\n`;
}

function lockJson(pid: number): string {
  return `${JSON.stringify({ token: "older-daemon", pid, startedAt: new Date().toISOString() })}\n`;
}

async function exitedPid(): Promise<number> {
  const child = Bun.spawn([process.execPath, "-e", ""]);
  await child.exited;
  return child.pid;
}

async function nidoFolders(): Promise<string[]> {
  return (await readdir(join(nestRoot, ".nido"))).sort();
}

describe("the catalog folder move", () => {
  test("moves the old folder, with its index and stale lock, before taking the lock", async () => {
    const index = indexJson("old.txt");
    await mkdir(oldDir());
    await writeFile(join(oldDir(), "index.json"), index);
    await writeFile(join(oldDir(), "lock.json"), lockJson(await exitedPid()));

    const release = await acquireCatalogLock(nestRoot, nodeFileSystem, 1000);
    expect(await nidoFolders()).toEqual(["catalog"]);
    expect(await readFile(join(newDir(), "index.json"), "utf8")).toBe(index);
    await release();
    expect(await readdir(newDir())).toEqual(["index.json"]);
  });

  test("doesn't move the old folder while a live process holds its lock", async () => {
    await mkdir(oldDir());
    await writeFile(join(oldDir(), "lock.json"), lockJson(process.pid));

    await expect(acquireCatalogLock(nestRoot, nodeFileSystem, 100)).rejects.toThrow(
      "The catalog is busy",
    );
    expect(await nidoFolders()).toEqual(["reconciliation"]);
  });

  test("moves the old folder when a later process has its lock holder's ID", async () => {
    await mkdir(oldDir());
    const lock = { ...JSON.parse(lockJson(process.pid)), processStartedAt: "another start time" };
    await writeFile(join(oldDir(), "lock.json"), JSON.stringify(lock));

    const release = await acquireCatalogLock(nestRoot, nodeFileSystem, 3000);
    expect(await nidoFolders()).toEqual(["catalog"]);
    await release();
  });

  test("uses the new folder when both exist and warns once", async () => {
    await mkdir(oldDir());
    await mkdir(newDir());
    const warnings: string[] = [];
    const warn = (message: string) => warnings.push(message);

    expect(await ensureCatalogLocation(nestRoot, nodeFileSystem, warn)).toBe("ready");
    expect(await ensureCatalogLocation(nestRoot, nodeFileSystem, warn)).toBe("ready");
    expect(warnings).toEqual([
      "Old catalog folder .nido/reconciliation/ is no longer used. Remove it once every Nido daemon is updated.",
    ]);
    expect(await nidoFolders()).toEqual(["catalog", "reconciliation"]);
  });

  test("creates only the new folder in a fresh Nest", async () => {
    const release = await acquireCatalogLock(nestRoot, nodeFileSystem, 1000);
    await release();
    expect(await nidoFolders()).toEqual(["catalog"]);
  });
});

describe("the catalog lock", () => {
  test("doesn't read a lock that's a symlink, and takes the lock", async () => {
    // A link to a file that names a live process: followed, it would keep the catalog busy.
    const outside = await mkdtemp(join(tmpdir(), "nido-catalog-lock-target-"));
    try {
      const target = join(outside, "lock.json");
      const live = lockJson(process.pid);
      await writeFile(target, live);
      await mkdir(newDir());
      await symlink(target, join(newDir(), "lock.json"));

      const release = await acquireCatalogLock(nestRoot, nodeFileSystem, 1000);
      expect((await lstat(join(newDir(), "lock.json"))).isFile()).toBe(true);
      await release();
      expect(await readFile(target, "utf8")).toBe(live);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

// A hard link makes the complete lock visible at once. Without hard links, callers wait for a new
// lock to finish writing. Only one caller should remove a stopped process's lock.
describe("taking the catalog lock at the same time", () => {
  const lockPath = () => join(newDir(), "lock.json");
  /** A promise and the function that settles it. */
  function gate() {
    let open = () => {};
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { opened, open };
  }

  test("a lock still being written is held: a second caller doesn't take it", async () => {
    const paused = gate();
    const resume = gate();
    // Creates the lock file empty, and waits before writing its holder into it.
    const slow: FileSystem = {
      ...nodeFileSystem,
      writeTextExclusive: async (path, content) => {
        if (path !== lockPath()) return nodeFileSystem.writeTextExclusive(path, content);
        await writeFile(path, "", { flag: "wx" });
        paused.open();
        await resume.opened;
        await writeFile(path, content);
      },
    };
    const first = acquireCatalogLock(nestRoot, slow, 2000);
    await Promise.race([paused.opened, first]);
    try {
      await expect(acquireCatalogLock(nestRoot, nodeFileSystem, 300)).rejects.toThrow(
        "The catalog is busy",
      );
    } finally {
      resume.open();
      await (
        await first
      )();
    }
  });

  test("where hard links aren't made, a young empty lock is held and an old one taken over", async () => {
    const noLinks: FileSystem = {
      ...nodeFileSystem,
      linkExclusive: () => Promise.reject(Object.assign(new Error("no links"), { code: "EPERM" })),
    };
    await mkdir(newDir());
    await writeFile(lockPath(), "");
    await expect(acquireCatalogLock(nestRoot, noLinks, 300)).rejects.toThrow("The catalog is busy");
    const old = new Date(Date.now() - 60_000);
    await utimes(lockPath(), old, old);
    const release = await acquireCatalogLock(nestRoot, noLinks, 1000);
    expect(JSON.parse(await readFile(lockPath(), "utf8"))).toMatchObject({ pid: process.pid });
    await release();
    expect(await readdir(newDir())).toEqual([]);
  });

  test("two callers taking over a stopped holder's lock never hold it at once", async () => {
    await mkdir(newDir());
    await writeFile(lockPath(), lockJson(await exitedPid()));
    const removing = gate();
    const resume = gate();
    let paused = false;
    // Stops once, just as it removes the stopped holder's lock.
    const slow: FileSystem = {
      ...nodeFileSystem,
      remove: async (path) => {
        if (path === lockPath() && !paused) {
          paused = true;
          removing.open();
          await resume.opened;
        }
        return nodeFileSystem.remove(path);
      },
    };
    const b = acquireCatalogLock(nestRoot, slow, 4000);
    await removing.opened;
    const a = acquireCatalogLock(nestRoot, nodeFileSystem, 4000);
    await Bun.sleep(300);
    resume.open();
    const first = await Promise.race([
      a.then((release) => ({ release, other: b })),
      b.then((release) => ({ release, other: a })),
    ]);
    let otherHolds = false;
    void first.other.then(() => {
      otherHolds = true;
    });
    await Bun.sleep(400);
    expect(otherHolds).toBe(false);
    await first.release();
    await (
      await first.other
    )();
    expect(await readdir(newDir())).toEqual([]);
  });

  test("a stopped holder's lock is still taken over", async () => {
    await mkdir(newDir());
    await writeFile(lockPath(), lockJson(await exitedPid()));
    const release = await acquireCatalogLock(nestRoot, nodeFileSystem, 1000);
    expect(JSON.parse(await readFile(lockPath(), "utf8"))).toMatchObject({ pid: process.pid });
    await release();
  });
});

describe("reading the catalog index", () => {
  test("reads the old folder's index when the new folder doesn't exist, without moving it", async () => {
    await mkdir(oldDir());
    await writeFile(join(oldDir(), "index.json"), indexJson("old.txt"));

    expect((await loadCatalogIndex(nestRoot))?.entries[0]?.path).toBe("old.txt");
    expect(await nidoFolders()).toEqual(["reconciliation"]);
  });

  test("never reads the old folder once the new one exists", async () => {
    await mkdir(oldDir());
    await writeFile(join(oldDir(), "index.json"), indexJson("old.txt"));
    await mkdir(newDir());

    expect(await loadCatalogIndex(nestRoot)).toBeNull();
    await writeFile(join(newDir(), "index.json"), indexJson("new.txt"));
    expect((await loadCatalogIndex(nestRoot))?.entries[0]?.path).toBe("new.txt");
  });
});

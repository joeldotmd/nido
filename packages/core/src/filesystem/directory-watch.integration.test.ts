import { describe, expect, test } from "bun:test";
import { watch, type FSWatcher } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { writeGitRepository } from "../testing/git-repository.js";
import { canLockFolders, UNREADABLE_MODES } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { watchDirectoryTree, type DirectoryWatchFileSystem } from "./directory-watch.js";
import { nidoTempName } from "./nest-exclusions.js";

const WAIT_MS = 3_000;

// macOS merges a new entry's creation into its later events for a few seconds. Bun reports those
// as a rename, which always signals, so a just-made file or `.git` can't show a change to only its
// times there.
const testUnlessMacOS = test.skipIf(process.platform === "darwin");

// macOS can deliver the setup's own changes long after the watch starts. So there, a quiet check
// only looks for signals from inside the ignored folder. Linux and Windows still require no signal
// at all.
const macOS = process.platform === "darwin";

/** On macOS, `quietIn` ignores signals from outside `folder`. Elsewhere any signal fails it. */
function signalRecorder() {
  let count = 0;
  const signalled: string[] = [];
  const waiters: Array<() => void> = [];
  return {
    onSignal(directory: string) {
      count += 1;
      signalled.push(directory);
      waiters.shift()?.();
    },
    next(): Promise<void> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no change was signalled")), WAIT_MS);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    async quiet(ms = 300): Promise<boolean> {
      const before = count;
      await new Promise((resolve) => setTimeout(resolve, ms));
      return count === before;
    },
    async quietIn(folder: string, ms = 300): Promise<boolean> {
      const before = signalled.length;
      await new Promise((resolve) => setTimeout(resolve, ms));
      const since = signalled.slice(before);
      if (!macOS) return since.length === 0;
      return since.every((directory) => relative(folder, directory).startsWith(".."));
    },
  };
}

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "nido-directory-watch-"));
  try {
    await mkdir(join(root, ".nido"));
    await mkdir(join(root, "notes"));
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("watchDirectoryTree", () => {
  test("signals a change in a nested folder, and in a folder added after a refresh", async () => {
    await withRoot(async (root) => {
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      // FSEvents on macOS can deliver the setup's own changes late; let them pass first.
      await signals.quiet();
      try {
        let next = signals.next();
        await writeFile(join(root, "notes/today.md"), "Today\n");
        await next;

        await mkdir(join(root, "notes/later"));
        await watch.refresh();
        await signals.quiet();
        next = signals.next();
        await writeFile(join(root, "notes/later/plan.md"), "Plan\n");
        await next;
      } finally {
        watch.close();
      }
    });
  });

  test("ignores .nido and stops signalling once closed", async () => {
    await withRoot(async (root) => {
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      // FSEvents on macOS can deliver the setup's own changes late; let them pass first.
      await signals.quiet();
      try {
        await writeFile(join(root, ".nido/state.json"), "{}\n");
        expect(await signals.quietIn(join(root, ".nido"))).toBe(true);
      } finally {
        watch.close();
      }
      await writeFile(join(root, "notes/after.md"), "After\n");
      expect(await signals.quiet()).toBe(true);
    });
  });

  test("ignores Nido's temp files, and signals the rename that ends a write", async () => {
    await withRoot(async (root) => {
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      await signals.quiet();
      try {
        const temp = join(root, "notes", nidoTempName("page.md", createId()));
        await writeFile(temp, "Page\n");
        expect(await signals.quiet()).toBe(true);
        const next = signals.next();
        await rename(temp, join(root, "notes/page.md"));
        await next;
      } finally {
        watch.close();
      }
    });
  });

  test("ignores writes inside .git, and signals a .git appearing or going", async () => {
    await withRoot(async (root) => {
      await writeGitRepository(root);
      await mkdir(join(root, ".git", "refs", "heads"));
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      await signals.quiet();
      try {
        await writeFile(join(root, ".git", "index"), "index\n");
        await writeFile(join(root, ".git", "refs", "heads", "main"), `${"0".repeat(40)}\n`);
        expect(await signals.quietIn(join(root, ".git"))).toBe(true);

        let next = signals.next();
        await writeGitRepository(join(root, "notes"));
        await next;
        // The new repository's folders aren't watched.
        expect(await watch.refresh()).toEqual([]);

        await signals.quiet();
        next = signals.next();
        await rm(join(root, "notes", ".git"), { recursive: true });
        await next;
      } finally {
        watch.close();
      }
    });
  });

  testUnlessMacOS("ignores a change to only a .git folder's own times", async () => {
    await withRoot(async (root) => {
      await writeGitRepository(root);
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      await signals.quiet();
      try {
        // What Windows reports to the parent's watchers, sometimes late, when an entry inside
        // `.git` is added or removed: a "change" to `.git` with a new modified time.
        await utimes(join(root, ".git"), new Date(), new Date());
        expect(await signals.quiet()).toBe(true);
      } finally {
        watch.close();
      }
    });
  });

  test("signals a change to a .git file, as a worktree has", async () => {
    await withRoot(async (root) => {
      await writeFile(join(root, "notes", ".git"), "gitdir: ../elsewhere\n");
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      await signals.quiet();
      try {
        const next = signals.next();
        await writeFile(join(root, "notes", ".git"), "gitdir: ../somewhere-else\n");
        await next;
      } finally {
        watch.close();
      }
    });
  });

  testUnlessMacOS("ignores a change to only a file's or folder's access time", async () => {
    await withRoot(async (root) => {
      const file = join(root, "notes/note.md");
      const folder = join(root, "notes/later");
      await writeFile(file, "# Note\n");
      await mkdir(folder);
      // Old enough to trust, and in whole seconds, so `utimes` can then move the access time alone.
      const modified = Math.floor(Date.now() / 1000) - 60;
      await utimes(file, modified, modified);
      await utimes(folder, modified, modified);
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      await signals.quiet();
      try {
        // What Windows reports for a read while its last-access updates are on.
        await utimes(file, modified + 30, modified);
        expect(await signals.quiet()).toBe(true);
        await utimes(folder, modified + 30, modified);
        expect(await signals.quiet()).toBe(true);

        const next = signals.next();
        await writeFile(file, "# Etad\n");
        await next;
      } finally {
        watch.close();
      }
    });
  });

  test("returns the folders it starts watching, once", async () => {
    await withRoot(async (root) => {
      const watch = await watchDirectoryTree(root, () => undefined);
      try {
        await mkdir(join(root, "notes/later"));
        expect(await watch.refresh()).toEqual([join(root, "notes/later")]);
        expect(await watch.refresh()).toEqual([]);
      } finally {
        watch.close();
      }
    });
  });

  test("walks only below the folders it's given", async () => {
    await withRoot(async (root) => {
      await mkdir(join(root, "inbox"));
      const watch = await watchDirectoryTree(root, () => undefined);
      try {
        await mkdir(join(root, "notes/later/still"), { recursive: true });
        await mkdir(join(root, "inbox/new"));
        expect((await watch.refresh([join(root, "notes")])).sort()).toEqual([
          join(root, "notes/later"),
          join(root, "notes/later/still"),
        ]);
        // A folder that's gone stops its watchers and those below it.
        await rm(join(root, "notes"), { recursive: true });
        expect(await watch.refresh([join(root, "notes"), join(root, "notes/later")])).toEqual([]);
        await mkdir(join(root, "notes"));
        expect((await watch.refresh([root])).sort()).toEqual([
          join(root, "inbox/new"),
          join(root, "notes"),
        ]);
      } finally {
        watch.close();
      }
    });
  });

  test("signals a change in a folder removed and made again", async () => {
    await withRoot(async (root) => {
      const signals = signalRecorder();
      const watch = await watchDirectoryTree(root, signals.onSignal);
      await signals.quiet();
      try {
        await rm(join(root, "notes"), { recursive: true });
        await mkdir(join(root, "notes"));
        expect(await watch.refresh()).toEqual([join(root, "notes")]);
        await signals.quiet();
        const next = signals.next();
        await writeFile(join(root, "notes/today.md"), "Today\n");
        await next;
      } finally {
        watch.close();
      }
    });
  });
});

/**
 * Refuse the reads and watch requests the test selects. `open` tracks live watchers, and
 * `asked` lists requested folders except for recursive watches on Windows and macOS.
 */
function refusingFileSystem(refusals: {
  read?: (path: string) => string | undefined;
  watch?: (path: string, open: number) => string | undefined;
}): { fs: DirectoryWatchFileSystem; open: Set<FSWatcher>; asked: string[] } {
  const open = new Set<FSWatcher>();
  const asked: string[] = [];
  const refuse = (code: string | undefined, path: string) => {
    if (code) throw Object.assign(new Error(`${code}: refused '${path}'`), { code });
  };
  const fs: DirectoryWatchFileSystem = {
    lstat,
    async readdir(path, options) {
      refuse(refusals.read?.(path), path);
      return readdir(path, options);
    },
    watch(path, options, listener) {
      if (!options.recursive) {
        asked.push(path);
        refuse(refusals.watch?.(path, open.size), path);
      }
      const watcher = watch(path, options, listener);
      const close = watcher.close.bind(watcher);
      open.add(watcher);
      watcher.close = () => {
        open.delete(watcher);
        close();
      };
      return watcher;
    },
  };
  return { fs, open, asked };
}

describe("watchDirectoryTree beside folders it can't read or watch", () => {
  test("watches the others, and the folder too once it can be read", async () => {
    await withRoot(async (root) => {
      const locked = join(root, "locked");
      await mkdir(join(locked, "inside"), { recursive: true });
      let isLocked = true;
      const code = (path: string) => (isLocked && path === locked ? "EACCES" : undefined);
      const { fs, open } = refusingFileSystem({ read: code, watch: code });
      const signals = signalRecorder();
      const set = await watchDirectoryTree(root, signals.onSignal, fs);
      try {
        await signals.quiet();
        const next = signals.next();
        await writeFile(join(root, "notes/today.md"), "Today\n");
        await next;
        // Never reported as newly watched, so a caller that repeats until nothing is new ends.
        expect(await set.refresh()).toEqual([]);
        expect(await set.refresh([locked])).toEqual([]);

        isLocked = false;
        expect((await set.refresh()).sort()).toEqual([locked, join(locked, "inside")]);
      } finally {
        set.close();
      }
      expect(open.size).toBe(0);
    });
  });

  for (const limit of ["ENOSPC", "EMFILE"]) {
    test(`keeps what it could watch when the computer's limit is reached (${limit})`, async () => {
      await withRoot(async (root) => {
        for (const name of ["one", "two", "three"]) await mkdir(join(root, name));
        let most = 2;
        const { fs, open, asked } = refusingFileSystem({
          watch: (_, count) => (count >= most ? limit : undefined),
        });
        const signals = signalRecorder();
        const set = await watchDirectoryTree(root, signals.onSignal, fs);
        try {
          // It stopped asking after the first refusal.
          expect(asked).toHaveLength(3);
          await signals.quiet();
          const next = signals.next();
          await writeFile(join(root, "today.md"), "Today\n");
          await next;
          most = Infinity;
          expect(await set.refresh()).toHaveLength(3);
          expect(await set.refresh()).toEqual([]);
        } finally {
          set.close();
        }
        expect(open.size).toBe(0);
      });
    });
  }

  test("closes what it opened when it fails to start", async () => {
    await withRoot(async (root) => {
      const { fs, open, asked } = refusingFileSystem({
        watch: (_, count) => (count === 1 ? "EIO" : undefined),
      });
      await expect(watchDirectoryTree(root, () => undefined, fs)).rejects.toThrow("EIO");
      expect(asked).toHaveLength(2);
      expect(open.size).toBe(0);
    });
  });

  test("fails when the top folder can't be read, or a drive fails", async () => {
    await withRoot(async (root) => {
      const top = refusingFileSystem({ read: (path) => (path === root ? "EACCES" : undefined) });
      await expect(watchDirectoryTree(root, () => undefined, top.fs)).rejects.toThrow("EACCES");
      const drive = refusingFileSystem({
        read: (path) => (path === join(root, "notes") ? "EIO" : undefined),
      });
      await expect(watchDirectoryTree(root, () => undefined, drive.fs)).rejects.toThrow("EIO");
    });
  });

  // On Linux, the parent watcher reports changes to a subfolder's permissions.
  // This test relies on that behavior, which we haven't checked on other systems.
  const testOnLinux = test.skipIf(!canLockFolders || process.platform !== "linux");
  testOnLinux("signals when a folder's permissions let it in", async () => {
    await withRoot(async (root) => {
      const locked = join(root, "locked");
      await mkdir(join(locked, "inside"), { recursive: true });
      for (const mode of UNREADABLE_MODES) {
        await chmod(locked, mode);
        const signals = signalRecorder();
        const set = await watchDirectoryTree(root, signals.onSignal);
        try {
          await signals.quiet();
          let next = signals.next();
          await chmod(locked, 0o755);
          await next;
          expect(await set.refresh()).toContain(join(locked, "inside"));
          await signals.quiet();
          next = signals.next();
          await writeFile(join(locked, "inside", `${mode}.md`), "Inside\n");
          await next;
        } finally {
          set.close();
          await chmod(locked, 0o755);
        }
      }
    });
  });
});

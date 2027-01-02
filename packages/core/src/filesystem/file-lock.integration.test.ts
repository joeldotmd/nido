import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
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
import { basename, join } from "node:path";
import { fileLockPath, fileLockTakeoverPath } from "./file-lock.js";
import { nodeFileSystem } from "./filesystem.js";
import { isNidoTempName } from "./nest-exclusions.js";
import { processStartTime } from "./process-start-time.js";
import { replaceFileText, ReplaceFileError, type ReplaceFileSystem } from "./replace-file.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-file-lock-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function file(name: string, content: string) {
  const path = join(dir, name);
  await writeFile(path, content);
  return { path, read: new Uint8Array(await readFile(path)) };
}

/** The code a swap was refused with, or "written". */
const outcome = (swap: Promise<void>) =>
  swap.then(
    () => "written",
    (error: unknown) => (error instanceof ReplaceFileError ? error.code : String(error)),
  );

/** A process ID that no running process has: a process that has finished. */
function finishedPid(): number {
  const done = Bun.spawnSync(["bun", "--version"]);
  return done.pid;
}

describe("the lock around a file's swap", () => {
  test("is beside the file, the same for every writer, and hidden as Nido's temp files are", () => {
    const lock = fileLockPath(join(dir, "plan.md"));
    expect(lock).toBe(fileLockPath(join(dir, "plan.md")));
    expect(lock).not.toBe(fileLockPath(join(dir, "other.md")));
    expect(lock.startsWith(join(dir, "plan.md"))).toBe(true);
    expect(isNidoTempName(basename(lock))).toBe(true);
  });

  test("makes the second of two swaps at once find the file changed, not write over the first", async () => {
    const { path, read } = await file("race.md", "old\n");
    let letGo!: () => void;
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    let renaming!: () => void;
    const inRename = new Promise<void>((resolve) => (renaming = resolve));
    const slow: ReplaceFileSystem = {
      ...nodeFileSystem,
      rename: async (from, to) => {
        renaming();
        await gate;
        return nodeFileSystem.rename(from, to);
      },
    };
    const first = outcome(replaceFileText(slow, path, "first\n", read));
    await inRename;
    // The second waits for the first, in this process for its turn; then the first finishes.
    const second = outcome(replaceFileText(nodeFileSystem, path, "second\n", read));
    setTimeout(letGo, 20);
    expect(await Promise.all([first, second])).toEqual(["written", "changed"]);
    expect(await readFile(path, "utf8")).toBe("first\n");
    expect(await readdir(dir)).toEqual(["race.md"]);
  });

  test("holds between two writers here that spell the file's path differently", async () => {
    await mkdir(join(dir, "real"));
    // A junction on Windows, which needs no special rights there.
    await symlink(join(dir, "real"), join(dir, "linked"), "junction");
    const { path, read } = await file(join("real", "race.md"), "old\n");
    let letGo!: () => void;
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    let renaming!: () => void;
    const inRename = new Promise<void>((resolve) => (renaming = resolve));
    const slow: ReplaceFileSystem = {
      ...nodeFileSystem,
      rename: async (from, to) => {
        renaming();
        await gate;
        return nodeFileSystem.rename(from, to);
      },
    };
    const first = outcome(replaceFileText(slow, path, "first\n", read));
    await inRename;
    const other = join(dir, "linked", "race.md");
    // The second finds the first's lock, and lets the first finish only once it has waited for it.
    const second = outcome(
      replaceFileText(nodeFileSystem, other, "second\n", read, {
        wait: async () => {
          letGo();
          await first;
        },
      }),
    );
    // Without the wait, the second is done here; let the first go so the test can say so.
    await second;
    letGo();
    expect(await Promise.all([first, second])).toEqual(["written", "changed"]);
    expect(await readFile(path, "utf8")).toBe("first\n");
    expect(await readdir(join(dir, "real"))).toEqual(["race.md"]);
  });

  test("left by a process that stopped is taken over", async () => {
    const { path, read } = await file("plan.md", "old\n");
    await writeFile(
      fileLockPath(path),
      `${JSON.stringify({ pid: finishedPid(), startedAt: "2026-01-01T00:00:00.000Z" })}\n`,
    );
    await replaceFileText(nodeFileSystem, path, "new\n", read);
    expect(await readFile(path, "utf8")).toBe("new\n");
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });

  test("left by a process that stopped is taken over by one writer at a time", async () => {
    await mkdir(join(dir, "real"));
    await symlink(join(dir, "real"), join(dir, "linked"), "junction");
    const { path, read } = await file(join("real", "plan.md"), "old\n");
    await writeFile(
      fileLockPath(path),
      `${JSON.stringify({ pid: finishedPid(), startedAt: "2026-01-01T00:00:00.000Z" })}\n`,
    );
    // The second writer's turn comes from another spelling, as another process's would.
    let going!: () => void;
    const secondGoing = new Promise<void>((resolve) => (going = resolve));
    let letGo!: () => void;
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    const slow: ReplaceFileSystem = {
      ...nodeFileSystem,
      rename: async (from, to) => {
        going();
        await gate;
        return nodeFileSystem.rename(from, to);
      },
    };
    let second: Promise<string> | undefined;
    const interrupted: ReplaceFileSystem = {
      ...nodeFileSystem,
      remove: async (target) => {
        // Just before the first writer removes the old lock, the second one gets as far as it can.
        if (target === fileLockPath(path) && !second) {
          second = outcome(
            replaceFileText(slow, join(dir, "linked", "plan.md"), "second\n", read, {
              wait: async (ms) => {
                going();
                await new Promise((resolve) => setTimeout(resolve, ms));
              },
            }),
          );
          await secondGoing;
        }
        return nodeFileSystem.remove(target);
      },
    };
    const first = await outcome(replaceFileText(interrupted, path, "first\n", read));
    letGo();
    const outcomes = [first, await second];
    expect(outcomes.filter((one) => one === "written")).toHaveLength(1);
    expect(outcomes).toContain("changed");
    expect(await readdir(join(dir, "real"))).toEqual(["plan.md"]);
  });

  test("isn't removed once another writer has taken it over and holds its own", async () => {
    await mkdir(join(dir, "real"));
    await symlink(join(dir, "real"), join(dir, "linked"), "junction");
    const { path, read } = await file(join("real", "plan.md"), "old\n");
    await writeFile(
      fileLockPath(path),
      `${JSON.stringify({ pid: finishedPid(), startedAt: "2026-01-01T00:00:00.000Z" })}\n`,
    );
    let renaming!: () => void;
    const inRename = new Promise<void>((resolve) => (renaming = resolve));
    let letGo!: () => void;
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    const slow: ReplaceFileSystem = {
      ...nodeFileSystem,
      rename: async (from, to) => {
        renaming();
        await gate;
        return nodeFileSystem.rename(from, to);
      },
    };
    let first: Promise<string> | undefined;
    const late: ReplaceFileSystem = {
      ...nodeFileSystem,
      linkExclusive: async (source, target) => {
        // This writer has found the old lock. Before it can clear it, the first writer, which
        // spells the folder another way, clears it, takes its own lock and starts its swap.
        if (target === fileLockTakeoverPath(path) && !first) {
          first = outcome(replaceFileText(slow, join(dir, "linked", "plan.md"), "first\n", read));
          await Promise.race([inRename, first]);
        }
        return nodeFileSystem.linkExclusive(source, target);
      },
    };
    const second = await outcome(
      replaceFileText(late, path, "second\n", read, {
        // It has to wait for the first writer's lock, so only then does that swap finish.
        wait: async () => {
          letGo();
          await first;
        },
      }),
    );
    letGo();
    expect([await first, second]).toEqual(["written", "changed"]);
    expect(await readFile(path, "utf8")).toBe("first\n");
    expect(await readdir(join(dir, "real"))).toEqual(["plan.md"]);
  });

  test("and a takeover left by a process that stopped are both cleared", async () => {
    const { path, read } = await file("plan.md", "old\n");
    const left = `${JSON.stringify({ pid: finishedPid(), startedAt: "2026-01-01T00:00:00.000Z" })}\n`;
    await writeFile(fileLockPath(path), left);
    await writeFile(fileLockTakeoverPath(path), left);
    expect(isNidoTempName(basename(fileLockTakeoverPath(path)))).toBe(true);
    await replaceFileText(nodeFileSystem, path, "new\n", read);
    expect(await readFile(path, "utf8")).toBe("new\n");
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });

  test("held by a running process is waited for, then the swap answers changed", async () => {
    const { path, read } = await file("plan.md", "old\n");
    // Another process that runs while the write waits.
    const other = Bun.spawn(["sleep", "30"]);
    const held = `${JSON.stringify({ pid: other.pid, startedAt: await processStartTime(other.pid) })}\n`;
    await writeFile(fileLockPath(path), held);
    let waits = 0;
    const swap = replaceFileText(nodeFileSystem, path, "new\n", read, {
      wait: async () => {
        waits += 1;
      },
    });
    expect(await outcome(swap)).toBe("changed");
    expect(waits).toBeGreaterThan(10);
    expect(await readFile(path, "utf8")).toBe("old\n");
    // It isn't this write's lock to remove.
    expect(await readFile(fileLockPath(path), "utf8")).toBe(held);
    other.kill();
  });

  test("that can't be read is waited for while new, and taken over once old", async () => {
    const { path, read } = await file("plan.md", "old\n");
    const lock = fileLockPath(path);
    await writeFile(lock, "{");
    const noWait = { wait: async () => undefined };
    expect(await outcome(replaceFileText(nodeFileSystem, path, "new\n", read, noWait))).toBe(
      "changed",
    );
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    await replaceFileText(nodeFileSystem, path, "new\n", read, noWait);
    expect(await readFile(path, "utf8")).toBe("new\n");
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });

  test("a process stopped while writing its lock doesn't hold up the next write", async () => {
    await mkdir(join(dir, "real"));
    await symlink(join(dir, "real"), join(dir, "linked"), "junction");
    const { path, read } = await file(join("real", "plan.md"), "old\n");
    let stop!: () => void;
    const stopped = new Promise<void>((resolve) => (stop = resolve));
    const stopping: ReplaceFileSystem = {
      ...nodeFileSystem,
      writeTextExclusive: async (target, content, mode) => {
        if (!content.startsWith('{"pid"')) {
          return nodeFileSystem.writeTextExclusive(target, content, mode);
        }
        // The file is made, then the process stops before any text is in it.
        await nodeFileSystem.writeTextExclusive(target, "", mode);
        stop();
        return new Promise<void>(() => undefined);
      },
    };
    // Its turn comes from another spelling, as another process's would.
    void replaceFileText(stopping, join(dir, "linked", "plan.md"), "lost\n", read);
    await stopped;
    let waits = 0;
    await replaceFileText(nodeFileSystem, path, "new\n", read, {
      wait: async () => {
        waits += 1;
      },
    });
    expect(waits).toBe(0);
    expect(await readFile(path, "utf8")).toBe("new\n");
  });

  test("this process left behind, as when its removal failed, doesn't block its next write", async () => {
    const { path, read } = await file("plan.md", "old\n");
    const failing: ReplaceFileSystem = {
      ...nodeFileSystem,
      remove: async (target) => {
        if (target === fileLockPath(path))
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        return nodeFileSystem.remove(target);
      },
    };
    await replaceFileText(failing, path, "new\n", read, { wait: async () => undefined });
    expect((await readdir(dir)).sort()).toEqual(["plan.md", basename(fileLockPath(path))].sort());
    let waits = 0;
    const next = new Uint8Array(await readFile(path));
    await replaceFileText(nodeFileSystem, path, "newer\n", next, {
      wait: async () => {
        waits += 1;
      },
    });
    expect(waits).toBe(0);
    expect(await readFile(path, "utf8")).toBe("newer\n");
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });

  test("a removal refused for a moment is tried again until the lock is gone", async () => {
    const { path, read } = await file("plan.md", "old\n");
    let refused = 0;
    const scanned: ReplaceFileSystem = {
      ...nodeFileSystem,
      remove: async (target) => {
        // A scanner that holds the lock for about 100 ms.
        if (target === fileLockPath(path) && refused++ < 5) {
          throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        }
        return nodeFileSystem.remove(target);
      },
    };
    let waited = 0;
    await replaceFileText(scanned, path, "new\n", read, {
      wait: async (ms) => {
        waited += ms;
      },
    });
    expect(waited).toBeGreaterThanOrEqual(100);
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });

  test("a stopped process's lock that can't be removed yet is waited for", async () => {
    const { path, read } = await file("plan.md", "old\n");
    await writeFile(
      fileLockPath(path),
      `${JSON.stringify({ pid: finishedPid(), startedAt: "2026-01-01T00:00:00.000Z" })}\n`,
    );
    let refused = 0;
    const scanned: ReplaceFileSystem = {
      ...nodeFileSystem,
      remove: async (target) => {
        if (target === fileLockPath(path) && refused++ < 5) {
          throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        }
        return nodeFileSystem.remove(target);
      },
    };
    let waited = 0;
    await replaceFileText(scanned, path, "new\n", read, {
      wait: async (ms) => {
        waited += ms;
      },
    });
    expect(waited).toBeGreaterThanOrEqual(100);
    expect(await readFile(path, "utf8")).toBe("new\n");
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });

  test("on Windows, a lock refused as in use is waited for, as a held one is", async () => {
    const { path, read } = await file("plan.md", "old\n");
    let refusals = 0;
    const pending: ReplaceFileSystem = {
      ...nodeFileSystem,
      linkExclusive: () => Promise.reject(Object.assign(new Error("EPERM"), { code: "EPERM" })),
      writeTextExclusive: async (target, content, mode) => {
        // A lock whose delete is still pending refuses a new one with EPERM, a few times.
        if (target === fileLockPath(path) && refusals++ < 3) {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        }
        return nodeFileSystem.writeTextExclusive(target, content, mode);
      },
    };
    let waits = 0;
    await replaceFileText(pending, path, "new\n", read, {
      platform: "win32",
      wait: async () => {
        waits += 1;
      },
    });
    expect(waits).toBe(3);
    expect(await readFile(path, "utf8")).toBe("new\n");
    refusals = 0;
    // Elsewhere the refusal is the system's answer, not a lock in use.
    const again = new Uint8Array(await readFile(path));
    expect(await outcome(replaceFileText(pending, path, "x\n", again, { platform: "linux" }))).toBe(
      "Error: EPERM",
    );
  });

  // In order: the code from Linux, macOS and Windows.
  test.each(["EPERM", "ENOTSUP", "EISDIR"])(
    "a drive that refuses hard links with %s still saves",
    async (code) => {
      const { path, read } = await file("plan.md", "old\n");
      let refused = 0;
      const noLinks: ReplaceFileSystem = {
        ...nodeFileSystem,
        linkExclusive: () => {
          refused += 1;
          return Promise.reject(Object.assign(new Error(code), { code }));
        },
      };
      expect(await outcome(replaceFileText(noLinks, path, "new\n", read))).toBe("written");
      expect(refused).toBe(1);
      expect(await readFile(path, "utf8")).toBe("new\n");
      expect(await readdir(dir)).toEqual(["plan.md"]);
    },
  );

  test("names that differ only in case or Unicode form share one lock", () => {
    /** The part of the lock's name after the file's own name: the same for one lock. */
    const lockOf = (name: string) => fileLockPath(name).slice(name.length);
    expect(lockOf("Page.md")).toBe(lockOf("page.md"));
    expect(lockOf("caf\u00e9.md")).toBe(lockOf("cafe\u0301.md"));
    expect(lockOf("plan.md")).not.toBe(lockOf("page.md"));
  });

  test("a writer in this process waits while another lets go of the lock, even when that's slow", async () => {
    const { path, read } = await file("plan.md", "a\n");
    let removing!: () => void;
    const removalStarted = new Promise<void>((resolve) => {
      removing = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    // The first writer's first removal is held up, then refused, as a scanner holding it would.
    const slowRemoval: ReplaceFileSystem = {
      ...nodeFileSystem,
      remove: async (target) => {
        if (target === fileLockPath(path) && first) {
          first = false;
          removing();
          await gate;
          throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
        }
        return nodeFileSystem.remove(target);
      },
    };
    const one = replaceFileText(slowRemoval, path, "a\n1\n", read);
    await removalStarted;
    const next = new Uint8Array(await readFile(path));
    let twoDone = false;
    const two = replaceFileText(nodeFileSystem, path, "a\n1\n2\n", next).then(() => {
      twoDone = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(twoDone).toBe(false);
    release();
    await Promise.all([one, two]);
    expect(await readFile(path, "utf8")).toBe("a\n1\n2\n");
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });

  // Every write waits for the disk, so a busy machine can take seconds.
  test("many writers in this process lose no write", async () => {
    const { path } = await file("plan.md", "");
    const writer = async (who: number) => {
      for (let line = 0; line < 3; line++) {
        for (;;) {
          const read = new Uint8Array(await readFile(path));
          const text = new TextDecoder().decode(read);
          try {
            await replaceFileText(nodeFileSystem, path, `${text}${who}-${line}\n`, read);
            break;
          } catch (error) {
            if (!(error instanceof ReplaceFileError)) throw error;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: 16 }, (_, who) => writer(who)));
    expect((await readFile(path, "utf8")).split("\n").filter(Boolean)).toHaveLength(48);
  }, 30_000);

  test("is let go when the swap is refused", async () => {
    const { path, read } = await file("plan.md", "old\n");
    await writeFile(path, "changed outside\n");
    expect(await outcome(replaceFileText(nodeFileSystem, path, "new\n", read))).toBe("changed");
    expect(await readdir(dir)).toEqual(["plan.md"]);
  });
});

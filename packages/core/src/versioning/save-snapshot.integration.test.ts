import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { GitCommandError } from "../git/git-errors.js";
import { isGitVersionAtLeast } from "../git/git-program.js";
import type { GitRunner } from "../git/git-runner.js";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { HISTORY_BRANCH, openHistory } from "./history-store.js";
import type { FileFacts } from "./save-file-list.js";
import {
  prepareSnapshot,
  saveSnapshot,
  type SnapshotInput,
  type WriteOptions,
} from "./save-snapshot.js";
import {
  checkHistory,
  describeTestFile,
  gitText,
  listTestFiles,
  rejection,
  removeFolder,
  tempFolder,
  testGitRunner,
  writeTestFile,
} from "./test-helpers.js";
import type { HistoryPaths } from "./versioning-paths.js";

describe("saveSnapshot", () => {
  let root: string;
  let workTree: string;
  let git: GitRunner;
  let history: HistoryPaths;

  const describeFile = (path: string) => describeTestFile(workTree, path);
  const wanted = (...paths: string[]) => listTestFiles(workTree, ...paths);
  const indexFiles = async () => (await readdir(join(root, "histories", "a"))).sort();

  function input(
    list: Map<string, FileFacts>,
    extra: Partial<SnapshotInput & WriteOptions> = {},
  ): SnapshotInput & WriteOptions {
    return {
      git,
      history,
      workTree,
      wanted: list,
      keep: () => false,
      describe: describeFile,
      message: "Saved changes\n\nNido-Reason: manual\n",
      now: new Date("2026-11-10T09:30:00.000Z"),
      ...extra,
    };
  }

  const tip = async () =>
    gitText(await git.run(["rev-parse", HISTORY_BRANCH], { gitDir: history.gitDir }));
  const show = async (path: string) =>
    (
      await git.run(["cat-file", "blob", `${HISTORY_BRANCH}:${path}`], { gitDir: history.gitDir })
    ).stdout.toString();

  /** A runner that lets `before` run just before the given Git command starts. */
  function interrupting(command: string, before: () => Promise<void>): GitRunner {
    return {
      program: git.program,
      run: async (args, options) => {
        if (args[0] === command) await before();
        return git.run(args, options);
      },
    };
  }

  /** Another writer: moves the branch to a new version with the same files. */
  async function otherWriterSaves(note: string): Promise<string> {
    const parent = await tip();
    const tree = gitText(
      await git.run(["rev-parse", `${parent}^{tree}`], { gitDir: history.gitDir }),
    );
    const version = gitText(
      await git.run(["commit-tree", tree, "-p", parent], {
        gitDir: history.gitDir,
        input: note,
        env: {
          GIT_AUTHOR_NAME: "Other",
          GIT_AUTHOR_EMAIL: "other@nido.invalid",
          GIT_COMMITTER_NAME: "Other",
          GIT_COMMITTER_EMAIL: "other@nido.invalid",
        },
      }),
    );
    await git.run(["update-ref", HISTORY_BRANCH, version, parent], { gitDir: history.gitDir });
    return version;
  }

  beforeEach(async () => {
    root = await tempFolder("save-snapshot");
    workTree = join(root, "nest");
    git = await testGitRunner();
    history = {
      gitDir: join(root, "histories", "a.git"),
      indexBase: join(root, "histories", "a", "main.index"),
    };
    await mkdir(join(root, "histories", "a"), { recursive: true });
    await openHistory(git, history.gitDir);
  });

  afterEach(async () => {
    try {
      await checkHistory(git, history.gitDir);
    } finally {
      await removeFolder(root);
    }
  });

  test("gives a new history with no files no version", async () => {
    expect(await saveSnapshot(input(new Map()))).toEqual({ status: "unchanged", warnings: [] });
    const refs = await git.run(["for-each-ref"], { gitDir: history.gitDir });
    expect(gitText(refs)).toBe("");
  });

  test("saves a version, and none when the files are the same", async () => {
    await writeTestFile(workTree, "notes/today.md", "one\n");
    const first = await saveSnapshot(input(await wanted("notes/today.md")));
    expect(first.status).toBe("saved");
    expect(await show("notes/today.md")).toBe("one\n");
    const second = await saveSnapshot(input(await wanted("notes/today.md")));
    expect(second).toEqual({ status: "unchanged", warnings: [] });
    expect(
      gitText(await git.run(["rev-list", "--count", HISTORY_BRANCH], { gitDir: history.gitDir })),
    ).toBe("1");
  });

  test("records a file that's gone, and one that's no longer wanted, as removed", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "b.md", "b\n");
    await saveSnapshot(input(await wanted("a.md", "b.md")));
    await saveSnapshot(input(await wanted("a.md")));
    const names = await git.run(["ls-tree", "-r", "--name-only", HISTORY_BRANCH], {
      gitDir: history.gitDir,
    });
    expect(gitText(names)).toBe("a.md");
  });

  test("keeps the last saved content of a path it's told to keep", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "locked/b.md", "b\n");
    await saveSnapshot(input(await wanted("a.md", "locked/b.md")));
    await writeTestFile(workTree, "a.md", "a2\n");
    const result = await saveSnapshot(
      input(await wanted("a.md"), { keep: (path) => path.startsWith("locked/") }),
    );
    expect(result.status).toBe("saved");
    expect(await show("locked/b.md")).toBe("b\n");
    expect(await show("a.md")).toBe("a2\n");
  });

  test("starts from the last version when its index is gone, so a kept path stays", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "locked/b.md", "b\n");
    await writeTestFile(workTree, "old.md", "old\n");
    await saveSnapshot(input(await wanted("a.md", "locked/b.md", "old.md")));
    await rm(`${history.indexBase}.${await tip()}`);
    await writeTestFile(workTree, "a.md", "a2\n");

    const result = await saveSnapshot(
      input(await wanted("a.md"), { keep: (path) => path.startsWith("locked/") }),
    );
    expect(result.status).toBe("saved");
    const names = await git.run(["ls-tree", "-r", "--name-only", HISTORY_BRANCH], {
      gitDir: history.gitDir,
    });
    expect(gitText(names)).toBe("a.md\nlocked/b.md");
    expect(await show("locked/b.md")).toBe("b\n");
    expect(await show("a.md")).toBe("a2\n");

    // With the index gone and nothing changed, there's still no new version.
    await rm(`${history.indexBase}.${await tip()}`);
    const again = await saveSnapshot(
      input(await wanted("a.md"), { keep: (path) => path.startsWith("locked/") }),
    );
    expect(again).toEqual({ status: "unchanged", warnings: [] });
  });

  test("reads a file again when it changed while the save was running", async () => {
    await writeTestFile(workTree, "draft.md", "first\n");
    const list = await wanted("draft.md");
    let changed = false;
    const result = await saveSnapshot(
      input(list, {
        describe: async (path) => {
          if (!changed) {
            changed = true;
            await writeTestFile(workTree, "draft.md", "second, and longer\n");
          }
          return describeFile(path);
        },
      }),
    );
    expect(result).toMatchObject({ status: "saved", warnings: [] });
    expect(await show("draft.md")).toBe("second, and longer\n");
  });

  test("warns about a file that never stops changing, and still saves", async () => {
    await writeTestFile(workTree, "log.txt", "0");
    let writes = 0;
    const result = await saveSnapshot(
      input(await wanted("log.txt"), {
        describe: async (path) => {
          writes += 1;
          await writeTestFile(workTree, "log.txt", "x".repeat(writes + 1));
          return describeFile(path);
        },
      }),
    );
    expect(result.status).toBe("saved");
    expect(result.warnings).toEqual([{ path: "log.txt", reason: "changing" }]);
  });

  test("saves on top of another writer's version when the branch moved meanwhile", async () => {
    await writeTestFile(workTree, "a.md", "one\n");
    await saveSnapshot(input(await wanted("a.md")));
    await writeTestFile(workTree, "a.md", "two\n");

    let others: string[] = [];
    const racing = interrupting("update-ref", async () => {
      if (others.length === 0) others = [await otherWriterSaves("other writer\n")];
    });
    const result = await saveSnapshot(input(await wanted("a.md"), { git: racing }));

    if (result.status !== "saved") throw new Error("expected a saved version");
    expect(await tip()).toBe(result.version);
    const parent = gitText(
      await git.run(["rev-parse", `${result.version}^`], { gitDir: history.gitDir }),
    );
    expect(parent).toBe(others[0] ?? "");
    expect(await show("a.md")).toBe("two\n");
  });

  test("stops with a clear message when the branch keeps moving", async () => {
    await writeTestFile(workTree, "a.md", "one\n");
    await saveSnapshot(input(await wanted("a.md")));
    await writeTestFile(workTree, "a.md", "two\n");

    let count = 0;
    const racing = interrupting("update-ref", async () => {
      count += 1;
      await otherWriterSaves(`other writer ${count}\n`);
    });
    const error = await rejection(saveSnapshot(input(await wanted("a.md"), { git: racing })));
    expect(error).toMatchObject({ code: "history-moved", path: history.gitDir });
    expect(await show("a.md")).toBe("one\n");
  });

  test("calls a failure to move the branch a Git failure when the branch didn't move", async () => {
    // Git reports "cannot lock ref" both when another writer moves the branch and when
    // a killed Git process leaves a lock behind. Here the branch stays put.
    await writeTestFile(workTree, "a.md", "one\n");
    await saveSnapshot(input(await wanted("a.md")));
    await writeTestFile(workTree, "a.md", "two\n");
    const leftover = join(history.gitDir, "refs", "heads", "main.lock");
    const locked = interrupting("update-ref", () => writeFile(leftover, ""));
    const error = await rejection(saveSnapshot(input(await wanted("a.md"), { git: locked })));
    expect(error).toMatchObject({ code: "git-failed" });
    expect(error).toHaveProperty("detail", expect.stringContaining("git update-ref failed (128)"));
    await rm(leftover);
    expect(await show("a.md")).toBe("one\n");
  });

  test("starts Git more often only when the progress is shown", async () => {
    const names = Array.from({ length: 1001 }, (_, index) => `f${index}.txt`);
    for (const name of names) await writeTestFile(workTree, name, "one");
    let batches = 0;
    const counting: GitRunner = {
      program: git.program,
      run: (args, options) => {
        if (args[0] === "update-index" && args.includes("--add")) batches += 1;
        return git.run(args, options);
      },
    };
    const progress: number[] = [];
    const onProgress = (files: number) => void progress.push(files);
    await saveSnapshot(input(await wanted(...names), { git: counting, onProgress }));
    expect(progress).toEqual([1000, 1001]);
    expect(batches).toBe(2);
    for (const name of names) await writeTestFile(workTree, name, "two!");
    await saveSnapshot(input(await wanted(...names), { git: counting }));
    expect(batches).toBe(3);
  });

  test.skipIf(!canLockFolders)(
    "hashes the files before an unreadable one again on their own, not after every later one",
    async () => {
      const names = Array.from(
        { length: 12 },
        (_, index) => `f${String(index).padStart(2, "0")}.md`,
      );
      for (const name of names) await writeTestFile(workTree, name, `${name}\n`);
      const list = await wanted(...names);
      const unreadable = ["f03.md", "f06.md", "f09.md"];
      for (const name of unreadable) await chmod(join(workTree, name), 0o000);
      const sent: string[][] = [];
      const counting: GitRunner = {
        program: git.program,
        run: (args, options) => {
          if (args[0] === "update-index" && args.includes("--add")) {
            sent.push(
              String(options?.input ?? "")
                .split("\0")
                .filter(Boolean),
            );
          }
          return git.run(args, options);
        },
      };
      try {
        const result = await saveSnapshot(input(list, { git: counting }));
        expect(result.status).toBe("saved");
        expect(result.warnings).toEqual(
          unreadable.map((path) => ({ path, reason: "unreadable" as const })),
        );
      } finally {
        for (const name of unreadable) await chmod(join(workTree, name), 0o644);
      }
      // The batch stopped at f03. We retry f00 once with f01 and f02, even if later batches fail.
      expect(sent.filter((batch) => batch.includes("f00.md"))).toHaveLength(2);
      expect(sent.flat().filter((path) => path === "f04.md")).toHaveLength(3);
    },
  );

  test.skipIf(!canLockFolders)(
    "stops when the history can't be written, instead of calling every file unreadable",
    async () => {
      await writeTestFile(workTree, "a.md", "one\n");
      await writeFile(join(workTree, "b.md"), "two\n");
      const objects = join(history.gitDir, "objects");
      await chmod(objects, 0o555);
      try {
        const error = await rejection(saveSnapshot(input(await wanted("a.md", "b.md"))));
        expect(error).toMatchObject({ code: "write-denied", path: join(root, "histories") });
      } finally {
        await chmod(objects, 0o755);
      }
    },
  );

  test("gives the next version nothing from a save that stopped before it wrote one", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "b.md", "b\n");
    await saveSnapshot(input(await wanted("a.md", "b.md")));

    await writeTestFile(workTree, "b.md", "changed\n");
    await writeTestFile(workTree, "c.md", "new\n");
    const stopping = interrupting("write-tree", () => Promise.reject(new Error("stopped")));
    const all = await wanted("a.md", "b.md", "c.md");
    const stopped = await rejection(saveSnapshot(input(all, { git: stopping })));
    expect(stopped).toMatchObject({ message: "stopped" });
    // A killed process leaves its copy behind too.
    await writeFile(`${history.indexBase}.save-left`, "a copy");

    await writeTestFile(workTree, "a.md", "a2\n");
    const others = { keep: (path: string) => path !== "a.md" };
    const saved = await saveSnapshot(input(await wanted("a.md"), others));
    expect(saved.status).toBe("saved");
    const names = await git.run(["ls-tree", "-r", "--name-only", HISTORY_BRANCH], {
      gitDir: history.gitDir,
    });
    expect(gitText(names)).toBe("a.md\nb.md");
    expect(await show("a.md")).toBe("a2\n");
    expect(await show("b.md")).toBe("b\n");
    expect(await indexFiles()).toEqual([`main.index.${await tip()}`]);
  });

  test("can be cancelled while Git reads the files, and leaves nothing for the next version", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "b.md", "b\n");
    await saveSnapshot(input(await wanted("a.md", "b.md")));
    const before = { tip: await tip(), files: await indexFiles() };
    await writeTestFile(workTree, "b.md", "b, cancelled\n");
    const stop = new AbortController();
    const cancelled = saveSnapshot(
      input(await wanted("a.md", "b.md"), {
        signal: stop.signal,
        describe: async (path) => {
          stop.abort(new Error("stop now"));
          return describeFile(path);
        },
      }),
    );
    expect(await rejection(cancelled)).toEqual(new Error("stop now"));
    expect({ tip: await tip(), files: await indexFiles() }).toEqual(before);

    await writeTestFile(workTree, "a.md", "a2\n");
    await saveSnapshot(input(await wanted("a.md"), { keep: (path) => path === "b.md" }));
    expect(await show("b.md")).toBe("b\n");
  });

  test("puts paths back to the last version before it writes one", async () => {
    await writeTestFile(workTree, "plans/a.md", "a\n");
    await writeTestFile(workTree, "b.md", "b\n");
    await saveSnapshot(input(await wanted("plans/a.md", "b.md")));
    // The folder is replaced by a file of the same name.
    await rm(join(workTree, "plans"), { recursive: true });
    await writeTestFile(workTree, "plans", "now a file\n");
    await writeTestFile(workTree, "new/c.md", "c\n");
    await writeTestFile(workTree, "b.md", "b2\n");

    const prepared = await prepareSnapshot(input(await wanted("plans", "new/c.md", "b.md")));
    expect(await prepared.removedPaths()).toEqual(["plans/a.md"]);
    await prepared.putBack((path) => /^(plans|new)(\/|$)/.test(path));
    expect(await prepared.removedPaths()).toEqual([]);
    await prepared.write({ message: "Saved changes\n" });
    await prepared.discard();

    const names = await git.run(["ls-tree", "-r", "--name-only", HISTORY_BRANCH], {
      gitDir: history.gitDir,
    });
    expect(gitText(names).split("\n")).toEqual(["b.md", "plans/a.md"]);
    expect(await show("b.md")).toBe("b2\n");
  });

  test("sees a replaced file that has the size and time of the old one", async () => {
    // Windows has no file number or change time, so Git there compares only size and seconds.
    const likeWindows: GitRunner = {
      program: git.program,
      run: (args, options) =>
        git.run(["-c", "core.checkStat=minimal", "-c", "core.trustctime=false", ...args], options),
    };
    const before = new Date("2026-11-10T09:00:00.000Z");
    const put = async (text: string) => {
      await writeTestFile(workTree, "a.txt", text);
      await utimes(join(workTree, "a.txt"), before, before);
    };
    await put("one");
    await saveSnapshot(input(await wanted("a.txt"), { git: likeWindows }));
    await put("two");
    const second = await saveSnapshot(input(await wanted("a.txt"), { git: likeWindows }));
    expect(second.status).toBe("saved");
    expect(await show("a.txt")).toBe("two");
  });

  test("keeps one index, named after the newest version", async () => {
    await writeTestFile(workTree, "a.md", "one\n");
    await saveSnapshot(input(await wanted("a.md")));
    const first = await tip();
    expect(await indexFiles()).toEqual([`main.index.${first}`]);
    await saveSnapshot(input(await wanted("a.md")));
    expect(await indexFiles()).toEqual([`main.index.${first}`]);
    await writeTestFile(workTree, "a.md", "two\n");
    await saveSnapshot(input(await wanted("a.md")));
    expect(await indexFiles()).toEqual([`main.index.${await tip()}`]);
  });

  test("ignores an index that isn't the newest version's", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "b.md", "b\n");
    await saveSnapshot(input(await wanted("a.md", "b.md")));
    const other = await otherWriterSaves("other writer\n");
    const result = await saveSnapshot(input(await wanted("a.md"), { keep: () => true }));
    expect(result.status).toBe("unchanged");
    expect(await indexFiles()).toEqual([`main.index.${other}`]);
  });

  test("copies the index with the time Git needs to notice a change right after a save", async () => {
    await writeTestFile(workTree, "a.md", "one\n");
    await saveSnapshot(input(await wanted("a.md")));
    const old = new Date("2026-11-10T09:30:00.000Z");
    await utimes(`${history.indexBase}.${await tip()}`, old, old);
    const times: Date[] = [];
    const looking: GitRunner = {
      program: git.program,
      run: async (args, options) => {
        if (args[0] === "update-index") times.push((await stat(options?.indexFile ?? "")).mtime);
        return git.run(args, options);
      },
    };
    await saveSnapshot(input(await wanted("a.md"), { git: looking }));
    expect(times[0]).toEqual(old);
  });

  test("writes a version without changes when the caller asks for one", async () => {
    await writeTestFile(workTree, "a.md", "one\n");
    await saveSnapshot(input(await wanted("a.md")));
    const first = await tip();
    const again = input(await wanted("a.md"), { evenIfUnchanged: true });
    expect(await saveSnapshot(again)).toEqual({
      status: "saved",
      version: await tip(),
      warnings: [],
    });
    const parent = await git.run(["rev-parse", `${HISTORY_BRANCH}^`], { gitDir: history.gitDir });
    expect(gitText(parent)).toBe(first);
  });

  test.each<[string, (index: Buffer) => Buffer]>([
    ["is empty", () => Buffer.alloc(0)],
    ["was cut short", (index) => index.subarray(0, 40)],
    ["isn't an index", () => Buffer.from("not an index")],
    // The first file's object ID starts 40 bytes after the 12-byte header.
    ["names a wrong object", (index) => Buffer.from(index).fill(0xab, 52, 72)],
    [
      "has a format Git doesn't know",
      (index) => {
        const body = Buffer.from(index.subarray(0, -20));
        body.writeUInt32BE(99, 4);
        return Buffer.concat([body, createHash("sha1").update(body).digest()]);
      },
    ],
  ])("builds the kept index again when it %s", async (_, damage) => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "b.md", "b\n");
    await saveSnapshot(input(await wanted("a.md", "b.md")));
    const kept = `${history.indexBase}.${await tip()}`;
    await writeFile(kept, damage(await readFile(kept)));

    await writeTestFile(workTree, "b.md", "b2\n");
    const others = { keep: (path: string) => path !== "b.md" };
    const saved = await saveSnapshot(input(await wanted("b.md"), others));
    expect(saved).toMatchObject({ status: "saved", warnings: [] });
    expect(await show("a.md")).toBe("a\n");
    expect(await show("b.md")).toBe("b2\n");
    expect(await indexFiles()).toEqual([`main.index.${await tip()}`]);
  });

  test("stops, and builds the index only once, when the disk is full", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await saveSnapshot(input(await wanted("a.md")));
    await writeFile(`${history.indexBase}.${await tip()}`, "not an index");
    let builds = 0;
    const full = interrupting("read-tree", () => {
      builds += 1;
      const text = "fatal: unable to write new index file: No space left on device";
      return Promise.reject(new GitCommandError("read-tree", 128, text, 1000));
    });
    const error = await rejection(saveSnapshot(input(await wanted("a.md"), { git: full })));
    expect(error).toMatchObject({ code: "storage-full" });
    expect(builds).toBe(1);
  });

  test.each([
    { command: "ls-files", exit: "timeout" as const, stderr: "", code: "git-timeout" },
    {
      command: "update-index",
      exit: 128,
      stderr: "fatal: Unable to write new index file: No space left on device",
      code: "storage-full",
    },
  ])("keeps a good index when $command stops with $code", async (failure) => {
    await writeTestFile(workTree, "a.md", "a\n");
    await saveSnapshot(input(await wanted("a.md")));
    const before = await indexFiles();
    const failing = interrupting(failure.command, () =>
      Promise.reject(new GitCommandError(failure.command, failure.exit, failure.stderr, 1000)),
    );
    const error = await rejection(saveSnapshot(input(await wanted("a.md"), { git: failing })));
    expect(error).toMatchObject({ code: failure.code });
    expect(await indexFiles()).toEqual(before);
  });

  test("puts the objects and the branch on the disk before it says saved", async () => {
    // Git before 2.40 doesn't include this hardware flush count in the trace.
    if (!isGitVersionAtLeast(git.program.version, "2.40.0")) return;
    await writeTestFile(workTree, "notes/a.md", "a\n");
    const steps: string[] = [];
    const tracing: GitRunner = {
      program: git.program,
      run: async (args, options) => {
        const trace = join(root, "trace");
        await rm(trace, { force: true });
        const env = { ...options?.env, GIT_TRACE2_EVENT: trace };
        const result = await git.run(args, { ...options, env });
        const flushes = /"category":"fsync","name":"hardware-flush","count":[1-9]/;
        if (flushes.test(await readFile(trace, "utf8"))) steps.push(args[0] ?? "");
        return result;
      },
    };
    const name = (path: string) => path.slice(history.gitDir.length + 1).replaceAll("\\", "/");
    const file = spyOn(nodeFileSystem, "syncFile").mockImplementation(async (path) => {
      steps.push(name(path));
    });
    const folder = spyOn(nodeFileSystem, "syncFolder").mockImplementation(async (path) => {
      if (name(path) === "objects/pack") return;
      steps.push(name(path).replace(/^objects\/[0-9a-f]{2}$/, "objects/xx"));
    });
    try {
      const saved = await saveSnapshot(input(await wanted("notes/a.md"), { git: tracing }));
      expect(saved.status).toBe("saved");
    } finally {
      file.mockRestore();
      folder.mockRestore();
    }
    // For this fixture, the blob, both trees, and the commit land in four distinct object folders.
    expect(steps).toEqual([
      "update-index",
      "write-tree",
      "commit-tree",
      ...Array<string>(4).fill("objects/xx"),
      "objects",
      "update-ref",
      "refs/heads/main",
      "refs/heads",
    ]);
  });

  // Both Linux sysfs files open successfully. Reading `speed` fails, while `mtu` returns
  // fewer bytes than its reported size, as if the file shrank during the read.
  const network = "sys/devices/virtual/net/lo";
  test.skipIf(!existsSync(`/${network}/speed`)).each([
    ["speed", "512m"],
    ["mtu", "512m"],
    // Lower Git's 512 MB threshold to 1 byte to trigger its large file errors with the same files.
    ["speed", "1"],
    ["mtu", "1"],
  ])(
    "saves the other files when reading %s stops partway, with big files from %s",
    async (name, big) => {
      await git.run(["config", "core.bigFileThreshold", big], { gitDir: history.gitDir });
      await writeTestFile(workTree, "a.md", "a\n");
      await writeTestFile(workTree, "z.md", "z\n");
      const good = [join(workTree, "a.md"), join(workTree, "z.md")].map((path) => path.slice(1));
      const bad = `${network}/${name}`;
      const list = await listTestFiles("/", good[0] ?? "", bad, good[1] ?? "");
      const describeAnywhere = (path: string) => describeTestFile("/", path);
      const saved = await saveSnapshot(input(list, { workTree: "/", describe: describeAnywhere }));
      expect(saved).toMatchObject({
        status: "saved",
        warnings: [{ path: bad, reason: "unreadable" }],
      });
      expect(await show(good[0] ?? "")).toBe("a\n");
      expect(await show(good[1] ?? "")).toBe("z\n");
      const packs = await readdir(join(history.gitDir, "objects", "pack")).catch(() => []);
      expect(packs.filter((file) => file.startsWith("tmp_"))).toEqual([]);
    },
  );

  /** Simulates Git 2.56's error when it can't read a large file and omits the path. */
  function withoutName(before?: () => Promise<void>): { git: GitRunner; failures: () => number } {
    let failures = 0;
    const nameless: GitRunner = {
      program: git.program,
      run: async (args, options) => {
        const result = await git.run(args, options);
        if (args[0] !== "update-index" || (result.exitCode === 0 && !before)) return result;
        failures += 1;
        await before?.();
        before = undefined;
        const stderr = "fatal: failed to read object data\n";
        return { exitCode: 128, stdout: Buffer.alloc(0), stderr };
      },
    };
    return { git: nameless, failures: () => failures };
  }

  test.skipIf(!existsSync(`/${network}/speed`))(
    "finds every unreadable file when Git doesn't name one",
    async () => {
      await git.run(["config", "core.bigFileThreshold", "1"], { gitDir: history.gitDir });
      await writeTestFile(workTree, "a.md", "a\n");
      await writeTestFile(workTree, "z.md", "z\n");
      const [first, last] = ["a.md", "z.md"].map((name) => join(workTree, name).slice(1));
      const bad = [`${network}/speed`, `${network}/mtu`];
      const list = await listTestFiles("/", first ?? "", ...bad, last ?? "");
      const nameless = withoutName();
      const saved = await saveSnapshot(
        input(list, {
          git: nameless.git,
          workTree: "/",
          describe: (path) => describeTestFile("/", path),
        }),
      );
      expect(saved).toMatchObject({
        status: "saved",
        warnings: bad.map((path) => ({ path, reason: "unreadable" as const })),
      });
      expect(await show(first ?? "")).toBe("a\n");
      expect(await show(last ?? "")).toBe("z\n");
      expect(nameless.failures()).toBe(1);
    },
  );

  test("finds a file that got shorter when Git doesn't name one", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "b.md", "a longer text\n");
    const list = await wanted("a.md", "b.md");
    const nameless = withoutName(() => writeTestFile(workTree, "b.md", "b\n"));
    const saved = await saveSnapshot(input(list, { git: nameless.git }));
    expect(saved).toMatchObject({
      status: "saved",
      warnings: [{ path: "b.md", reason: "unreadable" }],
    });
    expect(await show("a.md")).toBe("a\n");
  });

  test("stops when Git names no file and every file can be read", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    await writeTestFile(workTree, "b.md", "b\n");
    const nameless = withoutName(async () => {});
    const list = await wanted("a.md", "b.md");
    const error = await rejection(saveSnapshot(input(list, { git: nameless.git })));
    expect(error).toMatchObject({ code: "git-failed" });
    expect(nameless.failures()).toBe(1);
  });

  test.skipIf(!canLockFolders)(
    "warns about the right unreadable file when Git prints two names alike",
    async () => {
      const names = ["Icon\r", "Icon?", "Icon\u0001", "tab\t.md", "z.md"];
      for (const name of names) await writeTestFile(workTree, name, `${name}\n`);
      const closed = ["Icon\u0001", "tab\t.md"];
      for (const name of closed) await chmod(join(workTree, name), 0o000);
      const saved = await saveSnapshot(input(await wanted(...names)));
      expect(saved).toMatchObject({
        status: "saved",
        warnings: closed.map((path) => ({ path, reason: "unreadable" as const })),
      });
      for (const name of ["Icon\r", "Icon?", "z.md"]) expect(await show(name)).toBe(`${name}\n`);
    },
  );

  test("stops when the disk is full, also after a file that can't be read", async () => {
    await writeTestFile(workTree, "a.md", "a\n");
    const stderr = [
      "error: read error while indexing a.md: Input/output error",
      "error: unable to write file: No space left on device",
      "fatal: Unable to process path a.md\n",
    ].join("\n");
    const full: GitRunner = {
      program: git.program,
      run: async (args, options) =>
        args[0] === "update-index"
          ? { exitCode: 128, stdout: Buffer.alloc(0), stderr }
          : git.run(args, options),
    };
    const error = await rejection(saveSnapshot(input(await wanted("a.md"), { git: full })));
    expect(error).toMatchObject({ code: "storage-full" });
  });
});

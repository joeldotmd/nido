import { describe, expect, jest, test } from "bun:test";
import { createGitRunner, type GitChild, type SpawnGit } from "./git-runner.js";
import { GitCommandError } from "./git-errors.js";

const program = { path: "/usr/bin/git", version: "2.43.0" };

type Started = { file: string; args: string[]; cwd: string; env: Record<string, string> };

/** The fake child calls `behave` when the runner closes stdin. */
function fakeSpawn(
  behave: (child: {
    out(text: string): void;
    err(text: string): void;
    close(code: number | null): void;
  }) => void,
): { spawn: SpawnGit; started: Started[]; signals: string[]; inputs: string[] } {
  const started: Started[] = [];
  const signals: string[] = [];
  const inputs: string[] = [];
  const spawn: SpawnGit = (file, args, options) => {
    started.push({ file, args, ...options });
    let onOut: (chunk: Buffer) => void = () => undefined;
    let onErr: (chunk: Buffer) => void = () => undefined;
    let onClose: (code: number | null) => void = () => undefined;
    const child: GitChild = {
      stdout: { on: (_event, listener) => (onOut = listener) },
      stderr: { on: (_event, listener) => (onErr = listener) },
      stdin: {
        on: () => undefined,
        end(input) {
          inputs.push(typeof input === "string" ? input : Buffer.from(input).toString("utf8"));
          behave({
            out: (text) => onOut(Buffer.from(text)),
            err: (text) => onErr(Buffer.from(text)),
            close: (code) => onClose(code),
          });
        },
      },
      on(event: "error" | "close", listener: never) {
        if (event === "close") onClose = listener;
      },
      kill(signal) {
        signals.push(signal);
        onClose(null);
      },
    };
    return child;
  };
  return { spawn, started, signals, inputs };
}

describe("createGitRunner", () => {
  test("starts Git by its full path, at the top of the working folder, with the history named", async () => {
    const fake = fakeSpawn((child) => {
      child.out("done");
      child.close(0);
    });
    const git = createGitRunner({
      program,
      env: { PATH: "/usr/bin", GIT_DIR: "/elsewhere" },
      platform: "linux",
      spawn: fake.spawn,
    });
    const result = await git.run(["update-index", "--add", "-z", "--stdin"], {
      gitDir: "/v/nests/a.git",
      workTree: "/home/nest",
      indexFile: "/v/nests/a/main.index",
      input: "one.md\0two.md\0",
    });

    expect(result.stdout.toString("utf8")).toBe("done");
    const [call] = fake.started;
    expect(call?.file).toBe("/usr/bin/git");
    expect(call?.cwd).toBe("/home/nest");
    expect(call?.args.slice(-6)).toEqual([
      "--git-dir=/v/nests/a.git",
      "--work-tree=/home/nest",
      "update-index",
      "--add",
      "-z",
      "--stdin",
    ]);
    expect(call?.args).toContain("safe.directory=/v/nests/a.git");
    expect(call?.env.GIT_INDEX_FILE).toBe("/v/nests/a/main.index");
    expect(call?.env.GIT_DIR).toBeUndefined();
    expect(fake.inputs).toEqual(["one.md\0two.md\0"]);
  });

  test("syncs what a command writes only when the caller asks", async () => {
    const fake = fakeSpawn((child) => child.close(0));
    const git = createGitRunner({ program, spawn: fake.spawn });
    await git.run(["write-tree"], { gitDir: "/v/a.git", syncWrites: true });
    await git.run(["ls-files"], { gitDir: "/v/a.git" });
    const [write, read] = fake.started;
    expect(write?.args).toContain("core.fsync=loose-object,reference");
    expect(read?.args.join(" ")).not.toContain("core.fsync");
  });

  test("runs next to the history when a command has no working folder", async () => {
    const fake = fakeSpawn((child) => child.close(0));
    const git = createGitRunner({
      program,
      env: {},
      platform: "linux",
      spawn: fake.spawn,
    });
    await git.run(["write-tree"], { gitDir: "/v/nests/a.git" });
    expect(fake.started[0]?.cwd).toBe("/v/nests");
  });

  test("throws with the command, the exit code and Git's text when Git fails", async () => {
    const fake = fakeSpawn((child) => {
      child.err("fatal: bad object\n");
      child.close(128);
    });
    const git = createGitRunner({
      program,
      env: {},
      platform: "linux",
      spawn: fake.spawn,
    });
    const error = await git.run(["cat-file", "-p", "HEAD"]).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GitCommandError);
    expect(error).toMatchObject({
      command: "cat-file",
      exitCode: 128,
      stderr: "fatal: bad object\n",
    });
  });

  test("returns an exit code the caller allowed", async () => {
    const fake = fakeSpawn((child) => child.close(1));
    const git = createGitRunner({
      program,
      env: {},
      platform: "linux",
      spawn: fake.spawn,
    });
    const result = await git.run(["check-ignore", "-z", "--stdin"], { okExitCodes: [0, 1] });
    expect(result.exitCode).toBe(1);
  });

  test("stops a command that runs out of time", async () => {
    // The fake process exits only when the runner signals it.
    const fake = fakeSpawn(() => undefined);
    const git = createGitRunner({
      program,
      env: {},
      platform: "linux",
      spawn: fake.spawn,
    });
    const error = await git
      .run(["write-tree"], { timeoutMs: 10 })
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GitCommandError);
    expect(error).toMatchObject({ command: "write-tree", exitCode: "timeout", timeoutMs: 10 });
    expect(fake.signals).toEqual(["SIGTERM"]);
  });

  test("returns after a timeout even when a helper process keeps Git's output open", async () => {
    // Simulate a helper that keeps Git's output pipes open after Git is killed.
    // The runner never gets a "close" event.
    const fake = fakeSpawn(() => undefined);
    const stuck: SpawnGit = (file, args, options) => {
      const child = fake.spawn(file, args, options);
      return {
        ...child,
        kill(signal) {
          fake.signals.push(signal);
        },
      };
    };
    const git = createGitRunner({
      program,
      env: {},
      platform: "linux",
      spawn: stuck,
      killGraceMs: 10,
    });
    const error = await git
      .run(["bundle", "create"], { timeoutMs: 10 })
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ command: "bundle", exitCode: "timeout" });
    expect(fake.signals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  test("keeps a command that prints within its silence limit, and stops one that goes quiet", async () => {
    jest.useFakeTimers();
    try {
      let print: (text: string) => void = () => undefined;
      const fake = fakeSpawn((child) => (print = child.err));
      const git = createGitRunner({ program, env: {}, platform: "linux", spawn: fake.spawn });
      const running = git
        .run(["repack", "--progress"], { silenceTimeoutMs: 1_000 })
        .catch((reason: unknown) => reason);
      for (let part = 0; part < 5; part += 1) {
        jest.advanceTimersByTime(900);
        print("Counting objects\n");
      }
      expect(fake.signals).toEqual([]);
      jest.advanceTimersByTime(1_000);
      expect(fake.signals).toEqual(["SIGTERM"]);
      expect(await running).toMatchObject({ exitCode: "timeout", timeoutMs: 1_000 });
    } finally {
      jest.useRealTimers();
    }
  });

  test("never starts Git when the caller has already cancelled", async () => {
    const fake = fakeSpawn((child) => child.close(0));
    const git = createGitRunner({ program, env: {}, platform: "linux", spawn: fake.spawn });
    const reason = new Error("cancelled");
    const error = await git
      .run(["write-tree"], { signal: AbortSignal.abort(reason) })
      .catch((caught: unknown) => caught);
    expect(error).toBe(reason);
    expect(fake.started).toEqual([]);
  });

  test("stops a cancelled command and rejects with the signal's reason", async () => {
    const fake = fakeSpawn(() => undefined);
    const git = createGitRunner({ program, env: {}, platform: "linux", spawn: fake.spawn });
    const cancel = new AbortController();
    const reason = new Error("cancelled");
    const running = git
      .run(["write-tree"], { signal: cancel.signal })
      .catch((caught: unknown) => caught);
    cancel.abort(reason);
    expect(await running).toBe(reason);
    expect(fake.signals).toEqual(["SIGTERM"]);
  });

  test("on Windows, a cancelled command waits until its whole process tree has ended", async () => {
    const fake = fakeSpawn(() => undefined);
    const ended: number[] = [];
    let treeEnded: () => void = () => undefined;
    let close: () => void = () => undefined;
    const git = createGitRunner({
      program,
      env: {},
      platform: "win32",
      spawn: (file, args, options) => {
        const child = fake.spawn(file, args, options);
        close = () => child.kill("SIGKILL");
        return { ...child, pid: 42, exitCode: null };
      },
      endWindowsTree: (pid) => {
        ended.push(pid);
        return new Promise((resolve) => (treeEnded = resolve));
      },
    });
    const cancel = new AbortController();
    const reason = new Error("cancelled");
    let settled = false;
    const running = git
      .run(["write-tree"], { signal: cancel.signal })
      .catch((caught: unknown) => caught)
      .finally(() => (settled = true));

    cancel.abort(reason);
    // The launcher's pipes can close before the rest of the tree has ended.
    close();
    await Bun.sleep(0);
    expect(ended).toEqual([42]);
    expect(settled).toBe(false);

    treeEnded();
    expect(await running).toBe(reason);
  });
});

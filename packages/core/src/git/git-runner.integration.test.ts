import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { findGitProgram, type GitProgram } from "./git-program.js";
import { createGitRunner } from "./git-runner.js";

const run = promisify(execFile);
const slash = (path: string) => path.replaceAll("\\", "/");
const gitText = (result: { stdout: Buffer }) => result.stdout.toString("utf8").trim();
const MIXED_LINE_ENDINGS = "one\r\ntwo\nthree\r\n";
const AUTHOR = {
  GIT_AUTHOR_NAME: "Nido",
  GIT_AUTHOR_EMAIL: "nido@nido.invalid",
  GIT_COMMITTER_NAME: "Nido",
  GIT_COMMITTER_EMAIL: "nido@nido.invalid",
};

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(what: string, done: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await Bun.sleep(5);
  }
}

/** Windows can keep a folder locked briefly after a process in it has ended. */
async function removeFolder(folder: string): Promise<void> {
  const deadline = Date.now() + 4_000;
  for (;;) {
    try {
      return await rm(folder, { recursive: true, force: true });
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await Bun.sleep(50);
    }
  }
}

describe("the isolated Git runner", () => {
  let root: string;
  let hostileEnv: Record<string, string | undefined>;
  let hookMarker: string;
  let program: GitProgram;

  beforeAll(async () => {
    program = await findGitProgram();
  });

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "nido-git-runner-")));
    const userHome = join(root, "user");
    const hooks = join(userHome, "hooks");
    hookMarker = join(root, "hook-ran");
    await mkdir(hooks, { recursive: true });
    // Git runs this hook whenever a branch moves.
    await writeFile(
      join(hooks, "reference-transaction"),
      `#!/bin/sh\necho ran >> "${slash(hookMarker)}"\n`,
      { mode: 0o755 },
    );
    await writeFile(
      join(userHome, ".gitconfig"),
      [
        "[core]",
        "\tautocrlf = true",
        `\thooksPath = ${slash(hooks)}`,
        "[commit]",
        "\tgpgSign = true",
        "[gpg]",
        `\tprogram = ${slash(join(userHome, "no-such-gpg"))}`,
        "[init]",
        "\tdefaultBranch = trunk",
        "",
      ].join("\n"),
    );
    hostileEnv = {
      ...process.env,
      HOME: userHome,
      USERPROFILE: userHome,
      XDG_CONFIG_HOME: join(userHome, ".config"),
      GIT_CONFIG_GLOBAL: join(userHome, ".gitconfig"),
      GIT_DIR: join(root, "elsewhere.git"),
      GIT_WORK_TREE: join(root, "elsewhere"),
      GIT_INDEX_FILE: join(root, "elsewhere.index"),
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.autocrlf",
      GIT_CONFIG_VALUE_0: "true",
    };
    await mkdir(join(root, "work"));
    await writeFile(join(root, "work", "notes.txt"), MIXED_LINE_ENDINGS);
  });

  afterEach(() => removeFolder(root));

  test("the hostile setup does change what a plain Git stores", async () => {
    const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = hostileEnv;
    const plain = { cwd: join(root, "work"), env };
    const git = program.path;
    await run(git, ["init", "-q"], plain);
    await run(git, ["add", "notes.txt"], plain);
    const stored = await run(git, ["cat-file", "blob", ":notes.txt"], plain);
    expect(stored.stdout).toBe("one\ntwo\nthree\n");
    expect((await run(git, ["symbolic-ref", "HEAD"], plain)).stdout.trim()).toBe(
      "refs/heads/trunk",
    );
  });

  test("ignores the user's config, hooks, signing and GIT_* variables", async () => {
    const git = createGitRunner({ program, env: hostileEnv });
    const history = join(root, "history.git");
    const at = { gitDir: history, workTree: join(root, "work"), indexFile: join(root, "index") };

    await git.run(["init", "-q", "--bare", "--template=", "--initial-branch=main"], {
      gitDir: history,
    });
    await git.run(["update-index", "--add", "-z", "--stdin"], { ...at, input: "notes.txt\0" });
    const tree = gitText(await git.run(["write-tree"], at));
    const version = gitText(
      await git.run(["commit-tree", tree], {
        gitDir: history,
        input: "Save changes\n",
        env: AUTHOR,
      }),
    );
    await git.run(["update-ref", "refs/heads/main", version, "0".repeat(40)], { gitDir: history });

    const stored = await git.run(["cat-file", "blob", `${version}:notes.txt`], { gitDir: history });
    expect(stored.stdout.equals(Buffer.from(MIXED_LINE_ENDINGS))).toBe(true);
    const record = gitText(await git.run(["cat-file", "commit", version], { gitDir: history }));
    expect(record).not.toContain("gpgsig");
    expect(existsSync(hookMarker)).toBe(false);
    expect(gitText(await git.run(["symbolic-ref", "HEAD"], { gitDir: history }))).toBe(
      "refs/heads/main",
    );
    expect(existsSync(join(root, "elsewhere.git"))).toBe(false);
    expect(existsSync(join(root, "elsewhere.index"))).toBe(false);
    expect(existsSync(join(root, "work", ".git"))).toBe(false);
  });

  test("reports a failing command with Git's own text", async () => {
    const git = createGitRunner({ program });
    const error = await git
      .run(["rev-parse", "--git-dir"], { gitDir: join(root, "missing.git") })
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({ name: "GitCommandError", command: "rev-parse", exitCode: 128 });
    expect(error).toHaveProperty("stderr", expect.stringContaining("not a git repository"));
  });

  test("never runs a hook or fsmonitor program planted in the history", async () => {
    const git = createGitRunner({ program });
    const history = join(root, "history.git");
    await git.run(["init", "-q", "--bare", "--template="], { gitDir: history });
    const planted = join(history, "hooks");
    await mkdir(planted);
    const script = `#!/bin/sh\necho ran >> "${slash(hookMarker)}"\n`;
    await writeFile(join(planted, "reference-transaction"), script, { mode: 0o755 });
    await writeFile(join(planted, "fsmonitor.sh"), script, { mode: 0o755 });
    await appendFile(
      join(history, "config"),
      `[core]\n\thooksPath = ${slash(planted)}\n\tfsmonitor = ${slash(join(planted, "fsmonitor.sh"))}\n`,
    );
    const at = { gitDir: history, workTree: join(root, "work"), env: AUTHOR };

    await git.run(["add", "notes.txt"], at);
    await git.run(["commit", "-q", "-m", "Save changes"], at);
    await git.run(["status", "--porcelain"], at);

    expect(gitText(await git.run(["rev-list", "--count", "HEAD"], at))).toBe("1");
    expect(existsSync(hookMarker)).toBe(false);
  });

  test("copies from another folder only when the caller allows it", async () => {
    const git = createGitRunner({ program });
    const source = join(root, "source.git");
    const target = join(root, "target.git");
    await git.run(["init", "-q", "--bare", "--initial-branch=main"], { gitDir: source });
    await git.run(["init", "-q", "--bare"], { gitDir: target });
    const from = { gitDir: source, workTree: join(root, "work"), env: AUTHOR };
    await git.run(["add", "notes.txt"], from);
    await git.run(["commit", "-q", "-m", "Save changes"], from);
    // A repository's own config can't allow the copy.
    await appendFile(join(target, "config"), "[protocol]\n\tallow = always\n");
    const copy = ["fetch", "-q", source, "refs/heads/main:refs/heads/copied"];

    const refused = await git.run(copy, { gitDir: target }).catch((reason: unknown) => reason);
    expect(refused).toMatchObject({ name: "GitCommandError", command: "fetch", exitCode: 128 });
    expect(refused).toHaveProperty("stderr", expect.stringContaining("'file' not allowed"));

    await git.run(copy, { gitDir: target, allowProtocol: "file" });
    expect(gitText(await git.run(["rev-parse", "refs/heads/copied"], { gitDir: target }))).toBe(
      gitText(await git.run(["rev-parse", "refs/heads/main"], { gitDir: source })),
    );
  });

  /**
   * Starts a real command that holds the index lock while it waits for a slow helper. `gitId` is
   * the PID Git reports for itself. On Windows that isn't the PID of the launcher on the `PATH`.
   */
  async function startSlowCommand(signal: AbortSignal) {
    const git = createGitRunner({ program });
    const history = join(root, "history.git");
    const indexFile = join(root, "index");
    const helper = join(root, "helper-pid");
    const trace = join(root, "trace");
    await git.run(["init", "-q", "--bare", "--template="], { gitDir: history });
    await mkdir(join(history, "info"));
    await writeFile(join(history, "info", "attributes"), "* filter=slow\n");
    const marker = slash(helper);
    await appendFile(
      join(history, "config"),
      `[filter "slow"]\n\tclean = "echo $$ > '${marker}.new' && mv '${marker}.new' '${marker}' && sleep 60"\n`,
    );
    const running = git
      .run(["update-index", "--add", "notes.txt"], {
        gitDir: history,
        workTree: join(root, "work"),
        indexFile,
        env: { GIT_TRACE2_EVENT: slash(trace) },
        signal,
      })
      .catch((caught: unknown) => caught);
    await waitFor("the helper to start", () => existsSync(helper));
    // Git's session ID ends in its PID, in hexadecimal.
    const session = /"sid":"[^"/]*-P([0-9a-f]+)"/.exec(await readFile(trace, "utf8"));
    const gitId = Number.parseInt(session?.[1] ?? "", 16);
    const helperId = Number(await readFile(helper, "utf8"));
    return { running, gitId, helperId, lockFile: `${indexFile}.lock` };
  }

  test("ends Git itself when a command is cancelled, not only the program it started", async () => {
    const cancel = new AbortController();
    const reason = new Error("cancelled");
    const { running, gitId } = await startSlowCommand(cancel.signal);
    expect(isRunning(gitId)).toBe(true);

    cancel.abort(reason);

    expect(await running).toBe(reason);
    // The system may still report a PID briefly after its process has ended.
    await waitFor("Git to end", () => !isRunning(gitId));
  });

  // Windows ends Git without a signal it can handle, so its lock file stays.
  test.skipIf(process.platform === "win32")(
    "ends a cancelled command's helpers, and leaves no lock file",
    async () => {
      const cancel = new AbortController();
      const { running, helperId, lockFile } = await startSlowCommand(cancel.signal);
      expect(existsSync(lockFile)).toBe(true);

      cancel.abort();
      await running;

      expect(existsSync(lockFile)).toBe(false);
      await waitFor("the helper to end", () => !isRunning(helperId));
    },
  );
});

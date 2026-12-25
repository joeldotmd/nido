import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Runs the filter's command-line part in throwaway Git repositories shaped like GitHub's checkout of
// a pull request: a merge commit whose first parent is the tip of the base branch.
const script = path.join(import.meta.dir, "browser-test-changes.ts");
const folders: string[] = [];

// Each test starts many Git and Bun processes, which is slow on Windows.
setDefaultTimeout(30_000);

afterEach(() => {
  // Retries while a just-exited process still holds the folder (EBUSY on Windows).
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

// Git settings from the caller (such as GIT_DIR in a hook) must not reach the throwaway repository.
const cleanEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
);
const gitEnvironment = {
  ...cleanEnvironment,
  GIT_AUTHOR_NAME: "Nido Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Nido Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

function git(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: gitEnvironment });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
}

function commitFiles(cwd: string, files: string[], message: string) {
  for (const file of files) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), `${message}\n`, { flag: "a" });
  }
  git(cwd, "add", "--all");
  git(cwd, "commit", "-q", "-m", message);
}

/** One pull request commit: the files it appends a line to, or a function that makes it. */
type PullRequestCommit = string[] | ((cwd: string) => void);

/** A repository whose HEAD merges a pull request made of `pullRequestCommits` into `main`. */
function pullRequestCheckout(pullRequestCommits: PullRequestCommit[]): string {
  const cwd = mkdtempSync(path.join(tmpdir(), "nido-browser-test-changes-"));
  folders.push(cwd);
  git(cwd, "init", "-q", "-b", "main");
  commitFiles(cwd, ["README.md", "apps/web/src/App.tsx", "packages/core/src/a.ts"], "base");
  git(cwd, "checkout", "-q", "-b", "feature");
  pullRequestCommits.forEach((commit, index) =>
    typeof commit === "function" ? commit(cwd) : commitFiles(cwd, commit, `change ${index}`),
  );
  git(cwd, "checkout", "-q", "main");
  // Main moves on after the branch starts; its changes aren't the pull request's.
  commitFiles(cwd, ["apps/web/styles/main.css"], "main moved");
  git(cwd, "merge", "-q", "--no-ff", "-m", "merge", "feature");
  return cwd;
}

function runFilter(cwd: string, group: string, eventName = "pull_request") {
  const output = path.join(cwd, ".git", "github-output");
  const summary = path.join(cwd, ".git", "github-summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  const result = Bun.spawnSync(["bun", script, group], {
    cwd,
    env: {
      ...cleanEnvironment,
      GITHUB_EVENT_NAME: eventName,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
    },
  });
  return {
    exitCode: result.exitCode,
    stderr: result.stderr.toString(),
    output: readFileSync(output, "utf8"),
    summary: readFileSync(summary, "utf8"),
  };
}

describe("the filter's command-line part", () => {
  test("a docs-only pull request skips both groups", () => {
    const cwd = pullRequestCheckout([["README.md"]]);
    for (const group of ["stories", "journeys"]) {
      const result = runFilter(cwd, group);
      expect(result.output).toBe("run=false\n");
      expect(result.summary).toContain("no file in this pull request can affect them");
    }
  });

  test("a Core-only pull request skips the story tests and runs the journeys", () => {
    const cwd = pullRequestCheckout([["packages/core/src/a.ts"]]);
    expect(runFilter(cwd, "stories").output).toBe("run=false\n");
    const journeys = runFilter(cwd, "journeys");
    expect(journeys.output).toBe("run=true\n");
    expect(journeys.summary).toBe("Ran the journeys: `packages/core/src/a.ts` can affect them.\n");
  });

  test("a change to icon-roles.ts runs the story tests", () => {
    const cwd = pullRequestCheckout([["packages/core/src/icons/icon-roles.ts"]]);
    expect(runFilter(cwd, "stories").output).toBe("run=true\n");
    expect(runFilter(cwd, "journeys").output).toBe("run=true\n");
  });

  test("a broken story runs the story tests, even after a later Core-only push", () => {
    const brokenStory = runFilter(
      pullRequestCheckout([["apps/web/src/App.stories.tsx"]]),
      "stories",
    );
    expect(brokenStory.output).toBe("run=true\n");

    // The filter reads the whole pull request, not only its latest push.
    const cwd = pullRequestCheckout([["apps/web/src/App.stories.tsx"], ["packages/core/src/a.ts"]]);
    const stories = runFilter(cwd, "stories");
    expect(stories.output).toBe("run=true\n");
    expect(stories.summary).toBe(
      "Ran the story tests: `apps/web/src/App.stories.tsx` can affect them.\n",
    );
  });

  test("a moved file counts at both paths", () => {
    const cwd = pullRequestCheckout([
      (repository) => {
        mkdirSync(path.join(repository, "docs"));
        git(repository, "mv", "apps/web/src/App.tsx", "docs/App.tsx");
        git(repository, "commit", "-q", "-m", "move");
      },
    ]);
    const stories = runFilter(cwd, "stories");
    expect(stories.output).toBe("run=true\n");
    expect(stories.summary).toContain("`apps/web/src/App.tsx`");
  });

  test("a push always runs, without reading the changes", () => {
    const cwd = pullRequestCheckout([["README.md"]]);
    const result = runFilter(cwd, "stories", "push");
    expect(result.output).toBe("run=true\n");
    expect(result.summary).toContain("not a pull request, so it never skips");
  });

  test("a HEAD that isn't a merge commit runs, saying why", () => {
    const cwd = pullRequestCheckout([["README.md"]]);
    git(cwd, "checkout", "-q", "feature");
    const result = runFilter(cwd, "journeys");
    expect(result.output).toBe("run=true\n");
    expect(result.summary).toContain("HEAD isn't a merge commit with two parents (it has 1)");
  });

  test("an unknown group fails the step instead of skipping", () => {
    const cwd = pullRequestCheckout([["README.md"]]);
    const result = runFilter(cwd, "nonsense");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(
      'Unable to check group "nonsense": choose stories or journeys.',
    );
    expect(result.output).toBe("");
  });
});

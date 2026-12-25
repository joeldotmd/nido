import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { jobNames, testsStep } from "./already-tested.js";

// Runs the command-line part against a fake GitHub API on a free port, answering like the real
// REST API: the pull requests for a commit, the workflow runs for a head commit, a run's jobs,
// and commits.
const script = path.join(import.meta.dir, "already-tested.ts");
const mergeSha = "a".repeat(40);
const headSha = "b".repeat(40);
const folders: string[] = [];
const servers: ReturnType<typeof Bun.serve>[] = [];

// Each test starts a Bun process, which is slow on Windows.
setDefaultTimeout(30_000);

afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
  // Retries while a just-exited process still holds the folder (EBUSY on Windows).
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

type FakeGitHub = {
  trees: Record<string, string>;
  runs: unknown[];
  /** The jobs of run 42. */
  jobs?: unknown[];
  /** The jobs of other runs, by run ID. */
  jobsByRun?: Record<number, unknown[]>;
  pullsStatus?: number;
};

function fakeGitHub({
  trees,
  runs,
  jobs = everythingRan,
  jobsByRun = {},
  pullsStatus = 200,
}: FakeGitHub) {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (request.headers.get("authorization") !== "Bearer test-token") {
        return new Response("unauthorized", { status: 401 });
      }
      const route = url.pathname.replace("/repos/owner/repo/", "");
      if (route === `commits/${mergeSha}/pulls`) {
        if (pullsStatus !== 200) return new Response("no", { status: pullsStatus });
        return Response.json([
          { number: 3, merge_commit_sha: "c".repeat(40), merged_at: null, head: { sha: "x" } },
          {
            number: 7,
            merge_commit_sha: mergeSha,
            merged_at: "2026-11-15T00:00:00Z",
            head: { sha: headSha },
          },
        ]);
      }
      if (route === "actions/runs" && url.searchParams.get("head_sha") === headSha) {
        return Response.json({ total_count: runs.length, workflow_runs: runs });
      }
      const runJobs = /^actions\/runs\/(\d+)\/jobs$/.exec(route);
      if (runJobs) {
        const id = Number(runJobs[1]);
        const list = id === 42 ? jobs : jobsByRun[id];
        if (list) return Response.json({ total_count: list.length, jobs: list });
      }
      const commit = /^commits\/(\w+)$/.exec(route);
      const tree = commit ? trees[commit[1] as string] : undefined;
      if (tree) return Response.json({ sha: commit?.[1], commit: { tree: { sha: tree } } });
      return new Response("not found", { status: 404 });
    },
  });
  servers.push(server);
  return server.url.origin;
}

/** A job as the jobs API lists it; a browser job's tests step ran or the filter skipped it. */
const job = (name: string, tests?: "success" | "skipped") => ({
  id: name.length,
  name,
  status: "completed",
  conclusion: "success",
  steps: [
    { name: "Set up job", number: 1, status: "completed", conclusion: "success" },
    ...(tests
      ? [{ name: "Run the tests", number: 5, status: "completed", conclusion: tests }]
      : []),
  ],
});

const checkJobs = [
  job("Check (Linux)"),
  job("Check (Windows)"),
  job("Web unit tests (Windows)"),
  job("Check (macOS)"),
  job("Web unit tests (macOS)"),
];
const journeys = (tests: "success" | "skipped") =>
  ["Journeys (1/3)", "Journeys (2/3)", "Journeys (3/3)"].map((name) => job(name, tests));
const everythingRan = [...checkJobs, job("Story tests", "success"), ...journeys("success")];
const sameTree = { [mergeSha]: "t1", [headSha]: "t1" };

const passingRun = {
  id: 42,
  path: ".github/workflows/ci.yml",
  head_sha: headSha,
  conclusion: "success",
};

// Async, so the fake API in this process can answer while the script runs.
async function runScript(apiUrl: string) {
  const folder = mkdtempSync(path.join(tmpdir(), "nido-already-tested-"));
  folders.push(folder);
  const output = path.join(folder, "output");
  const summary = path.join(folder, "summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  const child = Bun.spawn(["bun", script], {
    env: {
      PATH: process.env.PATH,
      GITHUB_API_URL: apiUrl,
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_TOKEN: "test-token",
      GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/ci.yml@refs/heads/main",
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF: "refs/heads/main",
      GITHUB_SHA: mergeSha,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
    },
  });
  const exitCode = await child.exited;
  return {
    exitCode,
    output: readFileSync(output, "utf8"),
    summary: readFileSync(summary, "utf8"),
  };
}

describe("the already-tested command-line part", () => {
  test("main skips all test groups when every job passed and ran its tests", async () => {
    const result = await runScript(fakeGitHub({ trees: sameTree, runs: [passingRun] }));
    expect(result.exitCode).toBe(0);
    expect(result.output).toBe("checks=true\nstories=true\njourneys=true\n");
    expect(result.summary).toContain("Skipped the Linux, Windows and macOS checks,");
    expect(result.summary).not.toContain("Running what that run didn't test");
  });

  test("main runs the journeys when the pull request skipped their tests", async () => {
    const jobs = [...checkJobs, job("Story tests", "success"), ...journeys("skipped")];
    const result = await runScript(fakeGitHub({ trees: sameTree, runs: [passingRun], jobs }));
    expect(result.output).toBe("checks=true\nstories=true\njourneys=false\n");
    expect(result.summary).toContain("Running what that run didn't test: the journeys.");
  });

  test("main runs both browser suites when the pull request skipped them", async () => {
    const jobs = [...checkJobs, job("Story tests", "skipped"), ...journeys("skipped")];
    const result = await runScript(fakeGitHub({ trees: sameTree, runs: [passingRun], jobs }));
    expect(result.output).toBe("checks=true\nstories=false\njourneys=false\n");
  });

  test("main runs stories without step results and journeys without shard results", async () => {
    const jobs = [...checkJobs, { name: "Story tests", conclusion: "success" }];
    const result = await runScript(fakeGitHub({ trees: sameTree, runs: [passingRun], jobs }));
    expect(result.output).toBe("checks=true\nstories=false\njourneys=false\n");
  });

  test("main reruns all platform jobs if the macOS check is missing", async () => {
    const jobs = everythingRan.filter((candidate) => candidate.name !== "Check (macOS)");
    const result = await runScript(fakeGitHub({ trees: sameTree, runs: [passingRun], jobs }));
    expect(result.output).toBe("checks=false\nstories=true\njourneys=true\n");
  });

  test("main ignores results from older passing runs", async () => {
    const linuxFailed = everythingRan.map((candidate) =>
      candidate.name === "Check (Linux)" ? { ...candidate, conclusion: "failure" } : candidate,
    );
    const api = fakeGitHub({
      trees: sameTree,
      runs: [passingRun, { ...passingRun, id: 41 }],
      jobs: linuxFailed,
      jobsByRun: { 41: everythingRan },
    });
    const result = await runScript(api);
    expect(result.output).toBe("checks=false\nstories=true\njourneys=true\n");
    expect(result.summary).toContain("which passed CI run 42.");
  });

  test("a different tree runs everything", async () => {
    const api = fakeGitHub({ trees: { [mergeSha]: "t2", [headSha]: "t1" }, runs: [passingRun] });
    expect((await runScript(api)).output).toBe("checks=false\nstories=false\njourneys=false\n");
  });

  test("a run of another workflow, or a failed run, doesn't count", async () => {
    const api = fakeGitHub({
      trees: sameTree,
      runs: [
        { ...passingRun, path: ".github/workflows/other.yml" },
        { ...passingRun, id: 43, conclusion: "failure" },
      ],
    });
    const result = await runScript(api);
    expect(result.output).toBe("checks=false\nstories=false\njourneys=false\n");
    expect(result.summary).toContain("has no passing CI run for its head commit");
  });

  test("an API error runs everything and still exits cleanly", async () => {
    const api = fakeGitHub({ trees: {}, runs: [], pullsStatus: 403 });
    const result = await runScript(api);
    expect(result.exitCode).toBe(0);
    expect(result.output).toBe("checks=false\nstories=false\njourneys=false\n");
    expect(result.summary).toContain(`GET commits/${mergeSha}/pulls answered 403`);
  });
});

// Reads the real workflow file, so a renamed job or tests step fails here instead of silently
// making every push to `main` run that job again.
describe("the names the script looks up in .github/workflows/ci.yml", () => {
  const workflowFile = path.join(import.meta.dir, "..", ".github", "workflows", "ci.yml");
  type WorkflowJob = {
    name?: string;
    strategy?: { matrix?: { include?: Record<string, string>[]; shard?: string[] } };
    steps?: { name?: string }[];
  };
  const workflow = Bun.YAML.parse(readFileSync(workflowFile, "utf8")) as {
    jobs: Record<string, WorkflowJob>;
  };
  // GitHub reports the job name after substituting the matrix values.
  const namesOf = (job: WorkflowJob): string[] => {
    const name = job.name ?? "";
    const matrix = job.strategy?.matrix;
    if (!name.includes("${{")) return [name];
    if (matrix?.include) {
      return matrix.include.map((entry) =>
        name.replace(/\$\{\{ matrix\.(\w+) \}\}/g, (_, key: string) => entry[key] ?? ""),
      );
    }
    return (matrix?.shard ?? []).map((shard) => name.replace("${{ matrix.shard }}", shard));
  };
  const jobs = Object.values(workflow.jobs).flatMap((job) =>
    namesOf(job).map((name) => ({ name, steps: job.steps })),
  );

  test.each(Object.values(jobNames).flat())("a job is named %s", (name) => {
    expect(jobs.map((job) => job.name)).toContain(name);
  });

  test("the script lists exactly the platform and browser jobs in the workflow", () => {
    const listed = Object.values(jobNames).flat();
    const inWorkflow = jobs
      .map((job) => job.name)
      .filter((name) => /^(Check|Web unit tests|Story tests|Journeys)\b/.test(name))
      .filter((name) => !name.startsWith("Check what"));
    expect(inWorkflow.toSorted()).toEqual(listed.toSorted());
  });

  test.each([...jobNames.stories, ...jobNames.journeys])(
    `the %s job has a step named "${testsStep}"`,
    (name) => {
      const job = jobs.find((candidate) => candidate.name === name);
      expect(job?.steps?.map((step) => step.name)).toContain(testsStep);
    },
  );
});

import { describe, expect, test } from "bun:test";
import {
  decide,
  type Job,
  type Lookups,
  partsTested,
  type PullRequest,
  testsStep,
  workflowPath,
} from "./already-tested.js";

const mergeSha = "m".repeat(40);
const headSha = "h".repeat(40);

const check = (name: string): Job => ({ name, conclusion: "success", steps: [] });

/** A browser job that passed, with its tests step run or skipped by the pull request filter. */
const browserJob = (name: string, tests: "success" | "skipped"): Job => ({
  name,
  conclusion: "success",
  steps: [
    { name: "Check what this pull request can affect", conclusion: "success" },
    { name: testsStep, conclusion: tests },
  ],
});

/** The jobs of a pull request run that passed and ran every test. */
const everythingRan: Job[] = [
  check("Check (Linux)"),
  check("Check (Windows)"),
  check("Check (macOS)"),
  browserJob("Story tests", "success"),
  browserJob("Journeys", "success"),
];

type FakeOptions = {
  trees?: Record<string, string>;
  pullRequest?: PullRequest | undefined;
  /** The passing runs, newest first, with their jobs. Defaults to run 42 with `jobs`. */
  runs?: [number, Job[]][];
  jobs?: Job[];
};

/** Lookups for a pull request #7 merged as `mergeSha`, with these trees, passing runs and jobs. */
function fakeLookups(options: FakeOptions = {}): Lookups {
  const trees = options.trees ?? { [mergeSha]: "tree-a", [headSha]: "tree-a" };
  // An explicit `undefined` means "none", so check for the key rather than use defaults.
  const pullRequest = "pullRequest" in options ? options.pullRequest : { number: 7, headSha };
  const runs = new Map(options.runs ?? [[42, options.jobs ?? everythingRan]]);
  return {
    mergedPullRequest: async (sha) => (sha === mergeSha ? pullRequest : undefined),
    passingRuns: async () => [...runs.keys()],
    jobsOf: async (id) => runs.get(id) ?? [],
    treeOf: async (sha) => {
      const tree = trees[sha];
      if (!tree) throw new Error(`no commit ${sha}`);
      return tree;
    },
  };
}

const pushToMain = (lookups: Lookups) => decide("push", "refs/heads/main", mergeSha, lookups);
const nothingTested = { checks: false, stories: false, journeys: false };
const same = `${mergeSha} has the same files as pull request #7's head commit ${headSha}, which passed CI run 42.`;

describe("what a push to main still has to run after its pull request's CI", () => {
  test("when the passing run ran every job, nothing runs", async () => {
    expect(await pushToMain(fakeLookups())).toEqual({
      tested: { checks: true, stories: true, journeys: true },
      reason: `Skipped the Linux, Windows and macOS checks, the story tests and the journeys: ${same}`,
    });
  });

  test("a browser job the filter skipped on the pull request runs on main", async () => {
    const jobs = everythingRan.map((job) =>
      job.name === "Story tests" ? browserJob("Story tests", "skipped") : job,
    );
    expect(await pushToMain(fakeLookups({ jobs }))).toEqual({
      tested: { checks: true, stories: false, journeys: true },
      reason: `Skipped the Linux, Windows and macOS checks and the journeys: ${same} Running what that run didn't test: the story tests.`,
    });
  });

  test("when the filter skipped both browser jobs, both run on main", async () => {
    const jobs = [
      check("Check (Linux)"),
      check("Check (Windows)"),
      check("Check (macOS)"),
      browserJob("Story tests", "skipped"),
      browserJob("Journeys", "skipped"),
    ];
    expect(await pushToMain(fakeLookups({ jobs }))).toEqual({
      tested: { checks: true, stories: false, journeys: false },
      reason: `Skipped the Linux, Windows and macOS checks: ${same} Running what that run didn't test: the story tests and the journeys.`,
    });
  });

  test("a job missing from the run runs on main", async () => {
    const jobs = everythingRan.filter((job) => job.name !== "Journeys");
    expect((await pushToMain(fakeLookups({ jobs }))).tested).toEqual({
      checks: true,
      stories: true,
      journeys: false,
    });
    const noWindows = everythingRan.filter((job) => job.name !== "Check (Windows)");
    expect((await pushToMain(fakeLookups({ jobs: noWindows }))).tested.checks).toBe(false);
  });

  test("a pull request run from before macOS ran on pull requests runs all three checks", async () => {
    const noMacOS = everythingRan.filter((job) => job.name !== "Check (macOS)");
    expect(await pushToMain(fakeLookups({ jobs: noMacOS }))).toEqual({
      tested: { checks: false, stories: true, journeys: true },
      reason: `Skipped the story tests and the journeys: ${same} Running what that run didn't test: the Linux, Windows and macOS checks.`,
    });
  });

  test("a draft pull request run, whose macOS check skipped, runs all three checks", async () => {
    const draft = everythingRan.map((job) =>
      job.name === "Check (macOS)" ? { ...job, conclusion: "skipped" } : job,
    );
    expect(await pushToMain(fakeLookups({ jobs: draft }))).toEqual({
      tested: { checks: false, stories: true, journeys: true },
      reason: `Skipped the story tests and the journeys: ${same} Running what that run didn't test: the Linux, Windows and macOS checks.`,
    });
  });

  test("a draft run and the ready run that ran only macOS together skip everything", async () => {
    const draft = everythingRan.map((job) =>
      job.name === "Check (macOS)" ? { ...job, conclusion: "skipped" } : job,
    );
    const ready = everythingRan.map((job) =>
      job.name === "Check (macOS)" ? job : { ...job, conclusion: "skipped" },
    );
    const runs: [number, Job[]][] = [
      [42, ready],
      [41, draft],
    ];
    expect(await pushToMain(fakeLookups({ runs }))).toEqual({
      tested: { checks: true, stories: true, journeys: true },
      reason: `Skipped the Linux, Windows and macOS checks, the story tests and the journeys: ${mergeSha} has the same files as pull request #7's head commit ${headSha}, which passed CI runs 42 and 41.`,
    });
  });

  test("with only the ready run passing, what the draft run tested runs on main", async () => {
    const ready = everythingRan.map((job) =>
      job.name === "Check (macOS)" ? job : { ...job, conclusion: "skipped" },
    );
    expect(await pushToMain(fakeLookups({ runs: [[42, ready]] }))).toEqual({
      tested: nothingTested,
      reason: `Ran every check: ${same} That run tested none of the parts main would skip.`,
    });
  });

  test("a job counts when it passed in any of the runs", async () => {
    const linuxFailed = everythingRan.map((job) =>
      job.name === "Check (Linux)" ? { ...job, conclusion: "failure" } : job,
    );
    const linuxOnly = [check("Check (Linux)")];
    const runs: [number, Job[]][] = [
      [42, linuxFailed],
      [43, linuxOnly],
    ];
    expect((await pushToMain(fakeLookups({ runs }))).tested.checks).toBe(true);
    expect((await pushToMain(fakeLookups({ jobs: linuxFailed }))).tested.checks).toBe(false);
  });

  test("a run with none of the jobs runs everything", async () => {
    expect(await pushToMain(fakeLookups({ jobs: [] }))).toEqual({
      tested: nothingTested,
      reason: `Ran every check: ${same} That run tested none of the parts main would skip.`,
    });
  });

  test("a different tree (main moved) runs everything", async () => {
    const decision = await pushToMain(
      fakeLookups({ trees: { [mergeSha]: "tree-b", [headSha]: "tree-a" } }),
    );
    expect(decision).toEqual({
      tested: nothingTested,
      reason: `Ran every check: ${mergeSha} has different files from pull request #7's head commit ${headSha} (main moved).`,
    });
  });

  test("no merged pull request runs everything", async () => {
    const decision = await pushToMain(fakeLookups({ pullRequest: undefined }));
    expect(decision).toEqual({
      tested: nothingTested,
      reason: `Ran every check: no merged pull request produced ${mergeSha}.`,
    });
  });

  test("no passing run for the head commit runs everything", async () => {
    const decision = await pushToMain(fakeLookups({ runs: [] }));
    expect(decision).toEqual({
      tested: nothingTested,
      reason: `Ran every check: pull request #7 has no passing CI run for its head commit ${headSha}.`,
    });
  });

  test("a failed lookup runs everything, saying why", async () => {
    const decision = await pushToMain({
      ...fakeLookups(),
      mergedPullRequest: async () => {
        throw new Error("GET commits/x/pulls answered 403");
      },
    });
    expect(decision).toEqual({
      tested: nothingTested,
      reason:
        "Ran every check: looking up the pull request failed (GET commits/x/pulls answered 403).",
    });
    expect((await pushToMain(fakeLookups({ trees: { [mergeSha]: "tree-a" } }))).tested).toEqual(
      nothingTested,
    );
    const jobsFail: Lookups = {
      ...fakeLookups(),
      jobsOf: () => Promise.reject(new Error("GET actions/runs/42/jobs answered 500")),
    };
    expect((await pushToMain(jobsFail)).tested).toEqual(nothingTested);
  });

  test("anything but a push to main runs everything without a lookup", async () => {
    const neverCalled: Lookups = {
      mergedPullRequest: () => Promise.reject(new Error("must not look up")),
      passingRuns: () => Promise.reject(new Error("must not look up")),
      jobsOf: () => Promise.reject(new Error("must not look up")),
      treeOf: () => Promise.reject(new Error("must not look up")),
    };
    expect(await decide("pull_request", "refs/pull/7/merge", mergeSha, neverCalled)).toEqual({
      tested: nothingTested,
      reason:
        "Ran every check: this run is for a pull_request event on refs/pull/7/merge, not a push to main.",
    });
    expect((await decide("push", "refs/heads/other", mergeSha, neverCalled)).tested).toEqual(
      nothingTested,
    );
    expect((await decide("push", "refs/heads/main", undefined, neverCalled)).tested).toEqual(
      nothingTested,
    );
  });
});

describe("which parts a run's jobs really tested", () => {
  test("a browser job counts only when the job and its tests step passed", () => {
    const failedTests: Job = {
      ...browserJob("Story tests", "success"),
      steps: [{ name: testsStep, conclusion: "failure" }],
    };
    const noTestsStep: Job = { name: "Journeys", conclusion: "success", steps: [] };
    const checks = [check("Check (Linux)"), check("Check (Windows)"), check("Check (macOS)")];
    expect(partsTested([...checks, failedTests])).toEqual({
      checks: true,
      stories: false,
      journeys: false,
    });
    expect(partsTested([noTestsStep]).journeys).toBe(false);
  });

  test("Linux, Windows and macOS count only when all three passed", () => {
    const windowsSkipped: Job = { ...check("Check (Windows)"), conclusion: "skipped" };
    const macOSFailed: Job = { ...check("Check (macOS)"), conclusion: "failure" };
    expect(
      partsTested([check("Check (Linux)"), windowsSkipped, check("Check (macOS)")]).checks,
    ).toBe(false);
    expect(
      partsTested([check("Check (Linux)"), check("Check (Windows)"), macOSFailed]).checks,
    ).toBe(false);
  });
});

describe("the workflow path from GITHUB_WORKFLOW_REF", () => {
  test("reads the path between the repository and the ref", () => {
    expect(workflowPath("joeldotmd/nido/.github/workflows/ci.yml@refs/heads/main")).toBe(
      ".github/workflows/ci.yml",
    );
    expect(workflowPath("")).toBeUndefined();
    expect(workflowPath(undefined)).toBeUndefined();
  });
});

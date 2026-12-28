import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { jobsOf, neverStarted, planRerun, type Job, type Run } from "./ci-rerun-dropped.ts";

// Each row comes from a CI attempt and lists the job name, result, runner label, runner ID,
// and step count. GitHub cancelled the unstarted macOS jobs after about 15 minutes. Each
// had a runner ID of 0 and no steps.
type Row = [string, string | null, string | null, number | null, number];
const attempts: Record<string, Row[]> = {
  "51930280947-1": [
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001337, 7],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001338, 6],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001341, 12],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001342, 12],
    ["Web unit tests (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Check (Windows)", "success", "windows-latest", 1000001345, 6],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001343, 7],
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001344, 12],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Story tests", "success", "ubuntu-latest", 1000001346, 6],
  ],
  "51930280947-2": [
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Web unit tests (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001342, 12],
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001337, 7],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001341, 12],
    ["Story tests", "success", "ubuntu-latest", 1000001346, 6],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001343, 7],
    ["Check (Windows)", "success", "windows-latest", 1000001345, 6],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001344, 12],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001338, 6],
  ],
  "51930280947-3": [
    ["Web unit tests (macOS)", "success", "macos-latest", 1000001376, 6],
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001337, 7],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001338, 6],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001343, 7],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001342, 12],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001344, 12],
    ["Check (Windows)", "success", "windows-latest", 1000001345, 6],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001341, 12],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Story tests", "success", "ubuntu-latest", 1000001346, 6],
  ],
  "51911017671-1": [
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001192, 7],
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Web unit tests (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001193, 7],
    ["Check (Windows)", "success", "windows-latest", 1000001191, 6],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001199, 6],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001197, 12],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001196, 12],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001198, 12],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Story tests", "success", "ubuntu-latest", 1000001201, 6],
  ],
  "51911017671-2": [
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Web unit tests (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001192, 7],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001199, 6],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001197, 12],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001196, 12],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001198, 12],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001193, 7],
    ["Check (Windows)", "success", "windows-latest", 1000001191, 6],
    ["Story tests", "success", "ubuntu-latest", 1000001201, 6],
  ],
  "51911017671-3": [
    ["Web unit tests (macOS)", "success", "macos-latest", 1000001244, 6],
    ["Check (macOS)", "success", "macos-latest", 1000001259, 6],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Check (Windows)", "success", "windows-latest", 1000001191, 6],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001198, 12],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001196, 12],
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001192, 7],
    ["Story tests", "success", "ubuntu-latest", 1000001201, 6],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001197, 12],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001199, 6],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001193, 7],
  ],
  "51894167003-1": [
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001023, 7],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001024, 7],
    ["Check (Windows)", "success", "windows-latest", 1000001027, 6],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001025, 12],
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001029, 12],
    ["Web unit tests (macOS)", "success", "macos-latest", 1000001026, 6],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001028, 6],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001030, 12],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Story tests", "success", "ubuntu-latest", 1000001032, 6],
  ],
  "51894167003-2": [
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001023, 7],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Web unit tests (macOS)", "success", "macos-latest", 1000001026, 6],
    ["Check (Windows)", "success", "windows-latest", 1000001027, 6],
    ["Story tests", "success", "ubuntu-latest", 1000001032, 6],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001024, 7],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001029, 12],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001028, 6],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001030, 12],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001025, 12],
  ],
  "51894167003-3": [
    ["Check (macOS)", "success", "macos-latest", 1000001074, 6],
    ["Story tests", "success", "ubuntu-latest", 1000001032, 6],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001025, 12],
    ["Check (Linux)", "success", "ubuntu-latest", 1000001024, 7],
    ["Check (Windows)", "success", "windows-latest", 1000001027, 6],
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001023, 7],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001028, 6],
    ["Web unit tests (macOS)", "success", "macos-latest", 1000001026, 6],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001029, 12],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001030, 12],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
  ],
  "51840859860-1": [
    ["Check what the story tests need", "success", "ubuntu-latest", 1000000670, 7],
    ["Check (Linux)", "success", "ubuntu-latest", 1000000672, 7],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000000677, 6],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000000671, 12],
    ["Web unit tests (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Check (macOS)", "failure", "macos-latest", 1000000681, 6],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000000674, 12],
    ["Journeys (1/3)", "failure", "ubuntu-latest", 1000000673, 12],
    ["Check (Windows)", "success", "windows-latest", 1000000678, 6],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Story tests", "success", "ubuntu-latest", 1000000679, 6],
  ],
  "51917693535-1": [
    ["Check what the story tests need", "success", "ubuntu-latest", 1000001239, 7],
    ["Check (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Web unit tests (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000001241, 12],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000001238, 6],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000001240, 12],
    ["Check (Windows)", "failure", "windows-latest", 1000001237, 6],
    ["Check (Linux)", "failure", "ubuntu-latest", 1000001243, 7],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000001242, 12],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Story tests", "success", "ubuntu-latest", 1000001246, 6],
  ],
  "51867300200-1": [
    ["Check what the story tests need", "success", "ubuntu-latest", 1000000852, 7],
    ["Check (Windows)", "success", "windows-latest", 1000000856, 6],
    ["Web unit tests (macOS)", "cancelled", "macos-latest", 0, 0],
    ["Journeys (3/3)", "success", "ubuntu-latest", 1000000853, 12],
    ["Check (macOS)", "success", "macos-latest", 1000000883, 6],
    ["Web unit tests (Windows)", "success", "windows-latest", 1000000858, 6],
    ["Check (Linux)", "success", "ubuntu-latest", 1000000864, 7],
    ["Journeys (1/3)", "success", "ubuntu-latest", 1000000868, 12],
    ["Journeys (2/3)", "success", "ubuntu-latest", 1000000865, 12],
    ["Check what the pull request tested", "skipped", "ubuntu-latest", null, 0],
    ["Save caches (${{ matrix.os }})", "skipped", null, null, 0],
    ["Story tests", "success", "ubuntu-latest", 1000000874, 6],
  ],
};

const jobs = (attempt: string): Job[] =>
  attempts[attempt]!.map(([name, conclusion, label, runnerId, steps], id) => ({
    id,
    name,
    conclusion,
    labels: label === null ? [] : [label],
    runnerId,
    steps,
  }));
const failed = (attempt: number): Run => ({ id: 1, attempt, conclusion: "failure", newest: true });
const names = (attempt: string, run: Run) => {
  const plan = planRerun(run, jobs(attempt));
  return plan.kind === "none" ? plan : { kind: plan.kind, names: plan.jobs.map((job) => job.name) };
};

describe("planRerun on real CI attempts", () => {
  test("both macOS jobs dropped, everything else passed: one call reruns both", () => {
    for (const attempt of ["51930280947-1", "51930280947-2", "51911017671-1", "51911017671-2"]) {
      expect(names(attempt, failed(Number(attempt.slice(-1))))).toEqual({
        kind: "failed",
        names: expect.arrayContaining(["Check (macOS)", "Web unit tests (macOS)"]),
      });
    }
  });

  test("one macOS job dropped, the other passed: only the dropped one", () => {
    expect(names("51894167003-1", failed(1))).toEqual({ kind: "failed", names: ["Check (macOS)"] });
    expect(names("51894167003-2", failed(2))).toEqual({ kind: "failed", names: ["Check (macOS)"] });
    expect(names("51867300200-1", failed(1))).toEqual({
      kind: "failed",
      names: ["Web unit tests (macOS)"],
    });
  });

  test("the third attempt is left failed", () => {
    expect(names("51930280947-3", failed(3))).toEqual({
      kind: "none",
      reason: "the run has reached the limit of 3 attempts",
    });
  });

  test("a run that passed has nothing to rerun", () => {
    for (const attempt of ["51911017671-3", "51894167003-3"]) {
      expect(planRerun({ ...failed(3), conclusion: "success" }, jobs(attempt)).kind).toBe("none");
      expect(planRerun({ ...failed(2), conclusion: "success" }, jobs(attempt)).kind).toBe("none");
    }
  });

  test("a macOS job that ran and failed is never rerun; the dropped one beside it is, alone", () => {
    expect(names("51840859860-1", failed(1))).toEqual({
      kind: "jobs",
      names: ["Web unit tests (macOS)"],
    });
  });

  test("jobs that failed for real elsewhere: each dropped job is rerun alone", () => {
    expect(names("51917693535-1", failed(1))).toEqual({
      kind: "jobs",
      names: ["Check (macOS)", "Web unit tests (macOS)"],
    });
  });

  test("a run a newer push replaced, or one that ended cancelled, is left alone", () => {
    expect(names("51930280947-1", { ...failed(1), newest: false })).toEqual({
      kind: "none",
      reason: "a newer run replaced this one on the same branch",
    });
    expect(names("51930280947-1", { ...failed(1), conclusion: "cancelled" })).toEqual({
      kind: "none",
      reason: "the run ended cancelled",
    });
  });

  test("a failed run with no dropped job has nothing to rerun", () => {
    const ran = jobs("51840859860-1").filter((job) => job.name !== "Web unit tests (macOS)");
    expect(planRerun(failed(1), ran)).toEqual({
      kind: "none",
      reason: "no macOS job met the retry conditions",
    });
  });
});

describe("neverStarted", () => {
  const dropped = jobs("51894167003-1").find((job) => job.name === "Check (macOS)")!;

  test("only a macOS job, cancelled, with no runner and no steps", () => {
    expect(neverStarted(dropped)).toBe(true);
    expect(neverStarted({ ...dropped, labels: ["ubuntu-latest"] })).toBe(false);
    expect(neverStarted({ ...dropped, conclusion: "failure" })).toBe(false);
    expect(neverStarted({ ...dropped, runnerId: 1000001074 })).toBe(false);
    expect(neverStarted({ ...dropped, steps: 1 })).toBe(false);
  });
});

describe("jobsOf", () => {
  test("reads a job as GitHub answers it", () => {
    // Job 160442298892, Check (macOS) of run 51894167003, attempt 1, trimmed.
    const answer = {
      total_count: 1,
      jobs: [
        {
          id: 160442298892,
          run_attempt: 1,
          status: "completed",
          conclusion: "cancelled",
          name: "Check (macOS)",
          steps: [],
          labels: ["macos-latest"],
          runner_id: 0,
          runner_name: "",
          runner_group_name: "",
        },
      ],
    };
    expect(jobsOf(answer)).toEqual([
      {
        id: 160442298892,
        name: "Check (macOS)",
        conclusion: "cancelled",
        labels: ["macos-latest"],
        runnerId: 0,
        steps: 0,
      },
    ]);
  });

  test("refuses an answer it can't read", () => {
    expect(() => jobsOf({ jobs: [{ id: 1 }] })).toThrow("a job had no ID, name, labels or steps");
    expect(() => jobsOf({})).toThrow("the jobs weren't a list");
  });
});

describe("the workflow", () => {
  const root = path.resolve(import.meta.dir, "..");
  const read = (file: string): unknown =>
    Bun.YAML.parse(readFileSync(path.join(root, ".github/workflows", file), "utf8"));
  const workflow = JSON.stringify(read("rerun-dropped.yml"));
  const nameOf = (value: unknown) =>
    typeof value === "object" && value !== null && "name" in value ? value.name : null;

  // This workflow can request reruns even for pull requests. Check that it runs only the
  // script from main and that its actions are pinned to specific commits.
  test("follows CI and macOS by name, limits permissions, and pins GitHub actions", () => {
    const followed = [nameOf(read("ci.yml")), nameOf(read("macos.yml"))];
    expect(followed).toEqual(["CI", "macOS"]);
    expect(workflow).toContain(
      `"workflow_run":{"workflows":${JSON.stringify(followed)},"types":["completed"]}`,
    );
    expect(workflow).toContain('"permissions":{"actions":"write","contents":"read"}');
    const actions = [...workflow.matchAll(/"uses":"([^"]+)"/gu)].map((match) => match[1]);
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) expect(action).toMatch(/^actions\/[a-z-]+@[0-9a-f]{40}$/u);
    expect(workflow).toContain('"sparse-checkout":"scripts/ci-rerun-dropped.ts"');
    expect(workflow).not.toContain("head_sha");
  });
});

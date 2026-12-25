import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const action: unknown = Bun.YAML.parse(
  readFileSync(path.join(root, ".github/actions/check/action.yml"), "utf8"),
);

function steps(): Record<string, unknown>[] {
  if (typeof action !== "object" || action === null || !("runs" in action)) return [];
  const runs = action.runs;
  if (typeof runs !== "object" || runs === null || !("steps" in runs)) return [];
  const list = runs.steps;
  if (!Array.isArray(list)) return [];
  return list.filter((step): step is Record<string, unknown> => typeof step === "object");
}

describe("how many tests a CI job runs at once", () => {
  test("on self-hosted Linux only, the story tests run 1 test worker and the other parts 2", () => {
    const run = steps().find((step) => String(step.run).includes('bun run ci "$CI_PART"'));
    const env = run?.env;
    expect(typeof env === "object" && env !== null && "NIDO_TEST_WORKERS" in env).toBe(true);
    if (typeof env !== "object" || env === null || !("NIDO_TEST_WORKERS" in env)) return;
    expect(env.NIDO_TEST_WORKERS).toBe(
      "${{ runner.environment == 'self-hosted' && runner.os == 'Linux' && (inputs.part == 'stories' && '1' || '2') || '' }}",
    );
  });

  test("a Linux job logs the machine's cores and load before it runs", () => {
    const shown = steps().find((step) => String(step.run).includes("nproc"));
    expect(shown?.if).toBe("runner.os == 'Linux'");
    expect(String(shown?.run)).toContain("uptime");
  });
});

const workflow: unknown = Bun.YAML.parse(
  readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8"),
);

function jobSteps(name: string): Record<string, unknown>[] {
  if (typeof workflow !== "object" || workflow === null || !("jobs" in workflow)) return [];
  const jobs = workflow.jobs;
  if (typeof jobs !== "object" || jobs === null || !(name in jobs)) return [];
  const job: unknown = Object.entries(jobs).find(([key]) => key === name)?.[1];
  if (typeof job !== "object" || job === null || !("steps" in job)) return [];
  const list = job.steps;
  if (!Array.isArray(list)) return [];
  return list.filter((step): step is Record<string, unknown> => typeof step === "object");
}

describe("how long each Bun test may take in CI", () => {
  test("the self-hosted Linux check gives each Bun test 15s before it runs them", () => {
    const list = jobSteps("linux");
    const limit = list.findIndex((step) => String(step.run).includes("BUN_OPTIONS"));
    const check = list.findIndex((step) => step.uses === "./.github/actions/check");
    expect(limit).toBeGreaterThanOrEqual(0);
    expect(limit).toBeLessThan(check);
    expect(list[limit]?.if).toBe("runner.environment == 'self-hosted'");
    expect(list[limit]?.run).toBe('echo "BUN_OPTIONS=--timeout=15000" >> "$GITHUB_ENV"');
  });
});

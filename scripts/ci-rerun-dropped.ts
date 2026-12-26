// After CI finishes, rerun-dropped.yml runs this script from main with Node and no package
// install. GitHub can fail a run when a macOS job waits about 15 minutes for a runner and
// gets cancelled without running a step. Retry only those jobs in the latest run for the
// branch and event. Leave failures from jobs that ran for someone to investigate.

/** A job of one attempt of a workflow run, with what tells whether a runner ever took it. */
export type Job = {
  id: number;
  name: string;
  conclusion: string | null;
  labels: string[];
  runnerId: number | null;
  steps: number;
};

/** The CI run that ended, as the `workflow_run` event names it. */
export type Run = {
  id: number;
  attempt: number;
  conclusion: string | null;
  /** Whether no newer run of the workflow exists for its branch and event. */
  newest: boolean;
};

export type Plan =
  | { kind: "none"; reason: string }
  | { kind: "failed"; jobs: Job[] }
  | { kind: "jobs"; jobs: Job[] };

/** Stop after three attempts, including the original CI run. */
export const LAST_ATTEMPT = 3;

const ended = new Set(["success", "skipped", "neutral"]);

/** A macOS job no runner took: cancelled, no runner and no steps. */
export function neverStarted(job: Job): boolean {
  return (
    job.labels.some((label) => label.startsWith("macos")) &&
    job.conclusion === "cancelled" &&
    !job.runnerId &&
    job.steps === 0
  );
}

/**
 * What to rerun. When the dropped jobs are all the attempt's failures, one call reruns them all
 * (`failed`); otherwise each dropped job is rerun alone, so a job that failed stays as it ended.
 */
export function planRerun(run: Run, jobs: Job[]): Plan {
  // A run a newer push replaced on a pull request ends cancelled, not failed.
  if (run.conclusion !== "failure")
    return { kind: "none", reason: `the run ended ${run.conclusion}` };
  if (run.attempt >= LAST_ATTEMPT) {
    return { kind: "none", reason: `the run has reached the limit of ${LAST_ATTEMPT} attempts` };
  }
  if (!run.newest)
    return { kind: "none", reason: "a newer run replaced this one on the same branch" };
  const dropped = jobs.filter(neverStarted);
  if (dropped.length === 0)
    return { kind: "none", reason: "no macOS job met the retry conditions" };
  const failedToo = jobs.some(
    (job) => !dropped.includes(job) && (job.conclusion === null || !ended.has(job.conclusion)),
  );
  return { kind: failedToo ? "jobs" : "failed", jobs: dropped };
}

type Context = { apiUrl: string; repository: string; token: string };

async function call(context: Context, method: "GET" | "POST", endpoint: string) {
  const response = await fetch(`${context.apiUrl}/repos/${context.repository}/${endpoint}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${context.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!response.ok) throw new Error(`${method} ${endpoint} answered ${response.status}`);
  return method === "GET" ? response.json() : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The jobs of a GitHub jobs list, checking the shape of every field the plan reads. */
export function jobsOf(answer: unknown): Job[] {
  if (!isRecord(answer) || !Array.isArray(answer.jobs)) throw new Error("the jobs weren't a list");
  return answer.jobs.map((job): Job => {
    if (
      !isRecord(job) ||
      typeof job.id !== "number" ||
      typeof job.name !== "string" ||
      !Array.isArray(job.labels) ||
      !Array.isArray(job.steps)
    ) {
      throw new Error("a job had no ID, name, labels or steps");
    }
    return {
      id: job.id,
      name: job.name,
      conclusion: typeof job.conclusion === "string" ? job.conclusion : null,
      labels: job.labels.filter((label): label is string => typeof label === "string"),
      runnerId: typeof job.runner_id === "number" ? job.runner_id : null,
      steps: job.steps.length,
    };
  });
}

export async function main() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_EVENT_PATH } = process.env;
  if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !GITHUB_TOKEN || !GITHUB_EVENT_PATH) {
    throw new Error(
      "GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN and GITHUB_EVENT_PATH are needed",
    );
  }
  const context = { apiUrl: GITHUB_API_URL, repository: GITHUB_REPOSITORY, token: GITHUB_TOKEN };
  const { readFile } = await import("node:fs/promises");
  const event: unknown = JSON.parse(await readFile(GITHUB_EVENT_PATH, "utf8"));
  const run = isRecord(event) ? event.workflow_run : null;
  if (
    !isRecord(run) ||
    typeof run.id !== "number" ||
    typeof run.run_attempt !== "number" ||
    typeof run.workflow_id !== "number" ||
    typeof run.head_branch !== "string" ||
    typeof run.event !== "string"
  ) {
    throw new Error("the event named no workflow run");
  }
  const query = new URLSearchParams({ branch: run.head_branch, event: run.event, per_page: "1" });
  const newest: unknown = await call(
    context,
    "GET",
    `actions/workflows/${run.workflow_id}/runs?${query}`,
  );
  const latest =
    isRecord(newest) && Array.isArray(newest.workflow_runs) ? newest.workflow_runs[0] : undefined;
  const jobs = jobsOf(
    await call(
      context,
      "GET",
      `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
    ),
  );
  const plan = planRerun(
    {
      id: run.id,
      attempt: run.run_attempt,
      conclusion: typeof run.conclusion === "string" ? run.conclusion : null,
      newest: isRecord(latest) && latest.id === run.id,
    },
    jobs,
  );
  if (plan.kind === "none") {
    console.log(`Nothing to rerun: ${plan.reason}.`);
    return;
  }
  const names = plan.jobs.map((job) => job.name).join(", ");
  if (plan.kind === "failed") {
    await call(context, "POST", `actions/runs/${run.id}/rerun-failed-jobs`);
    console.log(`Retrying macOS jobs that never started: ${names}.`);
    return;
  }
  // GitHub may reject a second request while the first job reruns. If this workflow runs
  // again, the skipped job still appears as cancelled with no steps and can be retried.
  let rerun = 0;
  for (const job of plan.jobs) {
    try {
      await call(context, "POST", `actions/jobs/${job.id}/rerun`);
      console.log(`Retrying ${job.name} because it never started.`);
      rerun++;
    } catch (error) {
      console.log(`::warning::${job.name} wasn't rerun: ${String(error)}`);
    }
  }
  if (rerun === 0) throw new Error(`none of ${names} could be rerun`);
}

if (import.meta.main) await main();

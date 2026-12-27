// Decide which checks in `ci.yml` a push to `main` can skip.
//
// Reuse only the newest passing CI run for the merged pull request's head commit,
// and only if its tree matches the pushed tree. A failed lookup or missing match
// runs all three groups. A missing job reruns its group, including all shards for journeys.
//
// It finds the jobs and the tests step by name (`jobNames`, `testsStep`). A renamed job or step
// would only make `main` run it again, so `already-tested.integration.test.ts` checks that the
// names match `.github/workflows/ci.yml`.
//
// `bun scripts/already-tested.ts` writes `checks=`, `stories=` and `journeys=` (`true` when the
// pull request already tested that part) to $GITHUB_OUTPUT and one line to $GITHUB_STEP_SUMMARY.
// It reads the GitHub API with $GITHUB_TOKEN and imports only Bun and Node built-ins, so it runs
// before `bun install`.
import { appendFileSync } from "node:fs";

export type PullRequest = { number: number; headSha: string };

/** A job of a workflow run, with the conclusions of its steps. */
export type Job = {
  name: string;
  conclusion: string | null;
  steps: { name: string; conclusion: string | null }[];
};

/** What `decide` needs from GitHub. Each lookup may throw; that runs all three groups. */
export type Lookups = {
  /** The merged pull request whose merge produced `sha`, if any. */
  mergedPullRequest(sha: string): Promise<PullRequest | undefined>;
  /** The IDs of the successful CI runs for this pull request's head commit, newest first. */
  passingRuns(pullRequest: PullRequest): Promise<number[]>;
  /** The jobs of a workflow run's latest attempt. */
  jobsOf(runId: number): Promise<Job[]>;
  /** The tree a commit points to. */
  treeOf(sha: string): Promise<string>;
};

export type Part = "checks" | "stories" | "journeys";
export type Tested = Record<Part, boolean>;
export type Decision = { tested: Tested; reason: string };

/** The names of the jobs in `.github/workflows/ci.yml` that a push to `main` may skip, by part. */
export const jobNames: Record<Part, readonly string[]> = {
  // `main` never runs the macOS checks or reads their results from `macos.yml`.
  checks: ["Check (Linux)", "Check (Windows)", "Web unit tests (Windows)"],
  stories: ["Story tests"],
  journeys: ["Journeys (1/3)", "Journeys (2/3)", "Journeys (3/3)"],
};

/** The step in each browser job of `.github/workflows/ci.yml` that runs its tests. */
export const testsStep = "Run the tests";

const partLabels: Record<Part, string> = {
  checks: "the Linux and Windows checks",
  stories: "the story tests",
  journeys: "the journeys",
};

const nothingTested: Tested = { checks: false, stories: false, journeys: false };

const runAll = (why: string): Decision => ({
  tested: nothingTested,
  reason: `Ran every check: ${why}`,
});

const passed = (jobs: Job[], name: string) =>
  jobs.some((job) => job.name === name && job.conclusion === "success");

const testsRan = (jobs: Job[], name: string) =>
  jobs.some(
    (job) =>
      job.name === name &&
      job.conclusion === "success" &&
      job.steps.some((step) => step.name === testsStep && step.conclusion === "success"),
  );

/**
 * Every job in the group must pass. A journey shard can pass after skipping its tests,
 * so also check the test step in every browser job.
 */
export function partsTested(jobs: Job[]): Tested {
  return {
    checks: jobNames.checks.every((name) => passed(jobs, name)),
    stories: jobNames.stories.every((name) => testsRan(jobs, name)),
    journeys: jobNames.journeys.every((name) => testsRan(jobs, name)),
  };
}

const list = (labels: string[]) =>
  labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;

export async function decide(
  eventName: string | undefined,
  ref: string | undefined,
  sha: string | undefined,
  lookups: Lookups,
): Promise<Decision> {
  if (eventName !== "push" || ref !== "refs/heads/main" || !sha) {
    return runAll(`this run is for a ${eventName} event on ${ref}, not a push to main.`);
  }
  try {
    const pullRequest = await lookups.mergedPullRequest(sha);
    if (!pullRequest) return runAll(`no merged pull request produced ${sha}.`);
    const [runId] = await lookups.passingRuns(pullRequest);
    if (runId === undefined) {
      return runAll(
        `pull request #${pullRequest.number} has no passing CI run for its head commit ${pullRequest.headSha}.`,
      );
    }
    const [pushedTree, testedTree] = await Promise.all([
      lookups.treeOf(sha),
      lookups.treeOf(pullRequest.headSha),
    ]);
    if (pushedTree !== testedTree) {
      return runAll(
        `${sha} has different files from pull request #${pullRequest.number}'s head commit ${pullRequest.headSha} (main moved).`,
      );
    }
    const tested = partsTested(await lookups.jobsOf(runId));
    const parts = Object.keys(partLabels) as Part[];
    const skipped = parts.filter((part) => tested[part]).map((part) => partLabels[part]);
    const running = parts.filter((part) => !tested[part]).map((part) => partLabels[part]);
    const same = `${sha} has the same files as pull request #${pullRequest.number}'s head commit ${pullRequest.headSha}, which passed CI run ${runId}.`;
    if (skipped.length === 0) {
      return {
        tested,
        reason: `Ran every check: ${same} That run tested none of the parts main would skip.`,
      };
    }
    const rest =
      running.length === 0 ? "" : ` Running what that run didn't test: ${list(running)}.`;
    return { tested, reason: `Skipped ${list(skipped)}: ${same}${rest}` };
  } catch (error) {
    return runAll(`looking up the pull request failed (${(error as Error).message}).`);
  }
}

type GitHubContext = { apiUrl: string; repository: string; token: string; workflowPath: string };

async function getJson(context: GitHubContext, endpoint: string): Promise<unknown> {
  const response = await fetch(`${context.apiUrl}/repos/${context.repository}/${endpoint}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${context.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!response.ok) throw new Error(`GET ${endpoint} answered ${response.status}`);
  return response.json();
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const conclusionOf = (value: Record<string, unknown>) =>
  typeof value.conclusion === "string" ? value.conclusion : null;

/** Lookups through the GitHub REST API, checking the shape of every answer they use. */
export function gitHubLookups(context: GitHubContext): Lookups {
  return {
    async mergedPullRequest(sha) {
      const pulls = await getJson(context, `commits/${sha}/pulls`);
      if (!Array.isArray(pulls)) throw new Error("the pull request list wasn't a list");
      for (const pull of pulls) {
        if (!isRecord(pull) || pull.merge_commit_sha !== sha || !pull.merged_at) continue;
        const head = pull.head;
        if (typeof pull.number !== "number" || !isRecord(head) || typeof head.sha !== "string") {
          throw new Error("a pull request had no number or head commit");
        }
        return { number: pull.number, headSha: head.sha };
      }
      return undefined;
    },
    async passingRuns(pullRequest) {
      const answer = await getJson(
        context,
        `actions/runs?event=pull_request&status=success&per_page=100&head_sha=${pullRequest.headSha}`,
      );
      if (!isRecord(answer) || !Array.isArray(answer.workflow_runs)) {
        throw new Error("the workflow run list had no runs");
      }
      return answer.workflow_runs.flatMap((run: unknown) =>
        isRecord(run) &&
        run.path === context.workflowPath &&
        run.head_sha === pullRequest.headSha &&
        run.conclusion === "success" &&
        typeof run.id === "number"
          ? [run.id]
          : [],
      );
    },
    async jobsOf(runId) {
      const answer = await getJson(context, `actions/runs/${runId}/jobs?per_page=100`);
      if (!isRecord(answer) || !Array.isArray(answer.jobs)) {
        throw new Error(`the jobs of run ${runId} weren't a list`);
      }
      // A job or step with an unexpected shape is left out, so its part counts as not tested.
      return answer.jobs.filter(isRecord).flatMap((job): Job[] =>
        typeof job.name === "string" && Array.isArray(job.steps)
          ? [
              {
                name: job.name,
                conclusion: conclusionOf(job),
                steps: job.steps
                  .filter(isRecord)
                  .flatMap((step) =>
                    typeof step.name === "string"
                      ? [{ name: step.name, conclusion: conclusionOf(step) }]
                      : [],
                  ),
              },
            ]
          : [],
      );
    },
    async treeOf(sha) {
      const commit = await getJson(context, `commits/${sha}`);
      const tree = isRecord(commit) && isRecord(commit.commit) ? commit.commit.tree : undefined;
      if (!isRecord(tree) || typeof tree.sha !== "string") {
        throw new Error(`commit ${sha} had no tree`);
      }
      return tree.sha;
    },
  };
}

/** `.github/workflows/ci.yml` from `owner/repo/.github/workflows/ci.yml@refs/heads/main`. */
export function workflowPath(workflowRef: string | undefined): string | undefined {
  const match = /^[^/]+\/[^/]+\/(.+)@/.exec(workflowRef ?? "");
  return match?.[1];
}

if (import.meta.main) {
  const env = process.env;
  const repository = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  const path = workflowPath(env.GITHUB_WORKFLOW_REF);
  const decision =
    !repository || !token || !path
      ? runAll("GITHUB_REPOSITORY, GITHUB_TOKEN or GITHUB_WORKFLOW_REF is missing.")
      : await decide(
          env.GITHUB_EVENT_NAME,
          env.GITHUB_REF,
          env.GITHUB_SHA,
          gitHubLookups({
            apiUrl: env.GITHUB_API_URL ?? "https://api.github.com",
            repository,
            token,
            workflowPath: path,
          }),
        );
  console.log(decision.reason);
  const { checks, stories, journeys } = decision.tested;
  if (env.GITHUB_OUTPUT) {
    appendFileSync(
      env.GITHUB_OUTPUT,
      `checks=${checks}\nstories=${stories}\njourneys=${journeys}\n`,
    );
  }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${decision.reason}\n`);
}

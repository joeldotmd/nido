// Decides what a push to `main` still has to run after its pull request's CI.
//
// It finds the pull request the pushed commit merged, and the passing CI runs for that pull
// request's head commit. If the pushed commit's tree is identical to that head commit's tree,
// `main` didn't move under the pull request, so the jobs that run really tested would test the same
// files again. It reads the jobs of all those runs together: Linux, Windows and macOS are tested
// when each passed in one of them, and each browser job when its tests step really ran in one of
// them, not when the pull request filter skipped it. Anything else runs everything: a different
// tree, no pull request, no passing run or a failed lookup. A job that's missing or shaped
// differently makes only its own part run again. A pull request run from before macOS ran on pull
// requests has no macOS job, so `main` runs all three checks. On `main` the browser jobs' filter
// never skips, so a browser job that runs there runs its full tests.
//
// A draft pull request's run skips macOS. Taking the pull request out of draft starts a second run
// on the same head commit that runs only macOS, so the checks count as tested only once both runs
// passed. If only the draft run passed, its skipped macOS job makes `main` run all three checks.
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

/** What `decide` needs from GitHub. Each lookup may throw; that runs everything. */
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

/** The names of the jobs in `.github/workflows/ci.yml` that a push to `main` may skip. */
export const jobNames = {
  linux: "Check (Linux)",
  windows: "Check (Windows)",
  macos: "Check (macOS)",
  stories: "Story tests",
  journeys: "Journeys",
} as const;

/** The step in each browser job of `.github/workflows/ci.yml` that runs its tests. */
export const testsStep = "Run the tests";

const partLabels: Record<Part, string> = {
  checks: "the Linux, Windows and macOS checks",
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
 * Which parts the jobs of one or more runs really tested: a job counts when it passed in any of
 * them. A missing job or step counts as not tested.
 */
export function partsTested(jobs: Job[]): Tested {
  return {
    checks:
      passed(jobs, jobNames.linux) &&
      passed(jobs, jobNames.windows) &&
      passed(jobs, jobNames.macos),
    stories: testsRan(jobs, jobNames.stories),
    journeys: testsRan(jobs, jobNames.journeys),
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
    const runIds = await lookups.passingRuns(pullRequest);
    if (runIds.length === 0) {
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
    const jobs = await Promise.all(runIds.map((runId) => lookups.jobsOf(runId)));
    const tested = partsTested(jobs.flat());
    const parts = Object.keys(partLabels) as Part[];
    const skipped = parts.filter((part) => tested[part]).map((part) => partLabels[part]);
    const running = parts.filter((part) => !tested[part]).map((part) => partLabels[part]);
    const one = runIds.length === 1;
    const runs = `CI run${one ? "" : "s"} ${list(runIds.map(String))}`;
    const those = one ? "that run" : "those runs";
    const same = `${sha} has the same files as pull request #${pullRequest.number}'s head commit ${pullRequest.headSha}, which passed ${runs}.`;
    if (skipped.length === 0) {
      return {
        tested,
        reason: `Ran every check: ${same} ${one ? "That run" : "Those runs"} tested none of the parts main would skip.`,
      };
    }
    const rest =
      running.length === 0 ? "" : ` Running what ${those} didn't test: ${list(running)}.`;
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

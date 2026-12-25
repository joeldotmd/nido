# Verification and Definition of Done

## Purpose

Verification should match the change.

Run the smallest useful check first. Broaden it when you touch shared contracts, Core behavior, or multiple packages.

Never claim something is complete, fixed, or passing without evidence.

## Root Verification Gates

The GitHub-parity gate is:

```bash
bun run ci
```

It supports the three official Nido platforms—Linux, Windows, and macOS—and requires the exact Bun version pinned in `package.json`. It performs `bun install --frozen-lockfile`, then three parts, always in this order:

```text
checks:   bun run check (with NIDO_SKIP_BROWSER_TESTS=1)
          → bun run version:check
          → git diff --check
stories:  bun run test:web:stories
journeys: bun run test:e2e:all-sizes
```

`bun run ci <part>…` runs only the parts you name (still in that order); no names runs all three.

GitHub Actions must call this same repo-owned command rather than duplicating the sequence in workflow YAML. The workflow runs the `checks` part on Linux, Windows and macOS (`Check (Linux)`, `Check (Windows)` and `Check (macOS)`) for pushes to `main` (see below). On a pull request, Linux and Windows run on every push, drafts included; `Check (macOS)` runs only once the pull request is ready for review, and a draft shows it as skipped (`tooling.md`, "Current Repository Tooling", says why). `Check (Linux)` then runs the tests that only run as root, as root in a rootless container (`scripts/root-tests.ts`). The workflow runs the `stories` and `journeys` parts in two jobs of their own (`Story tests` and `Journeys`) on Linux only, since the UI doesn't depend on the operating system. `tooling.md` ("CI Runners") says which machines run each job. On a pull request, `scripts/browser-test-changes.ts` skips a group's tests when no file in the whole pull request can affect them (for example, docs only, or the CLI; Core or API changes skip the story tests but run the journeys). For the story tests it runs in a job of its own (`Check what the story tests need`), and `Story tests` then shows as skipped, without waiting for a runner. For the journeys it's the job's first step, and a skipped `Journeys` shows green, with the reason in its summary. A push to `main` never skips its browser tests on that basis. On a push to `main`, `scripts/already-tested.ts` skips the jobs the merged pull request's passing runs (the draft run and the one that took it out of draft) already tested on the same files; everything else runs. It looks those jobs up by name, so the browser jobs' test step must stay named `Run the tests` and the job names must match the script (`already-tested.integration.test.ts` checks this).

The full repository check, which CI's `checks` part runs, is:

```bash
bun run check
```

It currently runs:

```text
format:check
→ typecheck
→ test
→ demo-answers:check
→ test:split
→ build
→ test:e2e
```

`test` runs every workspace's tests and the root `scripts/` tests. `demo-answers:check` fails when the Web demo's sample answers in `apps/web/src/demo/` no longer match what the API answers for the sample Home; `bun run demo-answers` rewrites them, so commit the result with the change that caused it. `test:split` prints the share of unit, integration and end-to-end tests. `.agents/rules/testing.md` ("Test Levels") owns the levels, the target bands and what to report when a level is outside its band.

`test:e2e` runs the Playwright journeys in `e2e/journeys/` at desktop size, over a temporary sample Home, so they never reach your real Home. `test:e2e:all-sizes` runs them at desktop size too, plus the `@layout` journeys at tablet and phone sizes (`testing.md`, "Journeys at Each Screen Size"); `ci` runs that. Both run several Playwright workers at once, each on its own sample Home; `NIDO_E2E_WORKERS` sets how many (2 in CI). Each worker serves the Web app with a dev server, or, with `NIDO_E2E_WEB=built`, the run builds it once and every worker serves that build (`ci` sets it). Each worker's Web server runs on Node, as Vitest does (`tooling.md`). They need Playwright's Chromium, as the Storybook tests do, and `NIDO_SKIP_BROWSER_TESTS=1` skips both (`bun run ci checks` sets it).

`check:real-home` is the one check that reads your real Home, and only when you run it; neither `check` nor `ci` does. It needs a Home saved by `nido setup` or `nido home use`, and is skipped without one. It must stay read-only: it opens only items that already have an ID, never by path, which would give an item one, and it fails if anything in the Home changed, apart from what the daemon rewrites on its own, or if an item showed "Not found" or a load error.

### Local and GitHub Verification

Verify in the branch's worktree (`git-safety.md`, "Worktrees"). Use focused checks while iterating. Before calling the change done, run:

- `bun run typecheck` and `bun run format:check`;
- the tests for the packages and files you changed (`bun test <path>`, or `bunx vitest run <file>` in `apps/web`);
- the story files the change touches: `bun run --cwd apps/web test:stories <file>`;
- the journey files the change touches: `bun run test:e2e <file>`, or `bun run test:e2e:all-sizes <file>` when it has `@layout` journeys;
- screenshots of UI changes, in light and dark.

For a docs-only change, `bun run typecheck` and `bun run format:check` are enough.

Don't run the full `bun run check` or `bun run ci` locally. Locally the full run is slow, and its load can make `@nido/web` tests time out, even on a clean `main`. GitHub runs `bun run ci` on every pull request: `checks` on Linux and Windows, and `stories` and `journeys` on Linux only. `checks` on macOS waits until the pull request is out of draft. Its result is the gate, in this order:

1. Review is done, and every job but `Check (macOS)` passes on the draft.
2. The PR is marked ready for review. That starts a new run, which runs only `Check (macOS)`.
3. The PR is done only when that run passes too.

Report CI only once it has run.

A PR is also ready only when it merges cleanly into the latest `main`. Check it before calling it ready: `gh pr view <n> --json mergeable,mergeStateStatus`. If it conflicts, rebase it as `git-safety.md` ("Keeping a PR Branch Current") says.

If CI fails, fix it when the change caused it. If it's a known flaky test that has nothing to do with the change, rerun the failed job once (`gh run rerun <run-id> --failed`) and say so in the PR.

`.agents/rules/testing.md` owns how tests should be designed. This file owns which evidence is required before completion.

## 1. Type Checking

Use the package's typecheck script when it has one.

Otherwise run TypeScript against the relevant config, for example:

```bash
bunx tsc --noEmit
```

Do not weaken compiler flags or add `any` just to make the check pass.

## 2. Tests

Use the repo's existing test scripts.

Typical order:

1. Run the targeted tests for the code you changed.
2. When you touched shared types or Core logic, also run the tests of the packages that use them. CI runs the full suite.
3. Never say "all tests pass" unless you actually ran them.

## 3. Runtime Sanity Checks

Typechecks do not prove runtime behavior.

When runnable behavior changes:

- **API:** start/exercise the Fastify route with a real request
- **MCP:** run the tool or fetch the resource
- **CLI:** execute the command and inspect the output
- **Web:** verify the build and relevant component/interaction behavior using the available test/runtime tools
- **Filesystem / Templates:** inspect generated files on disk
- **Sync / Reconciliation:** verify both source objects and affected derived/materialized views

## 4. When a Check Cannot Run

If a check cannot run because of missing credentials, environment limits, or an external dependency:

- say which check was skipped
- say why
- do not turn "untested" into "verified"

## Reconstructable Reports for Non-Trivial Work

When a task changes several files, touches user data/security, or is handed to an executor/reviewer, report
enough evidence to reconstruct the result:

```text
ROOT / BRANCH / HEAD:
TASK:
CHANGED PATHS:
PRE-EXISTING WORK PRESERVED:
VERIFICATION RUN: command -> result
VERIFICATION NOT RUN: command -> reason
DOC/RULE IMPACT:
KNOWN FOLLOW-UPS:
STATUS: COMPLETE | PARTIAL | BLOCKED
```

Do not force this template onto trivial edits.

## Definition of Done Checklist

A task is done when:

1. [ ] Code works and matches the approved spec.
2. [ ] Package boundaries still hold (`packages/core` stays pure).
3. [ ] TypeScript checks pass with zero errors.
4. [ ] Relevant tests pass.
5. [ ] Runtime behavior is verified where applicable.
6. [ ] Agent parity is maintained (`.agents/rules/agent-flow-parity.md`).
7. [ ] Changed modules still have clear responsibilities (`.agents/rules/modularity.md`).
8. [ ] Existing capabilities were checked before adding duplicate logic (`.agents/rules/reuse.md`).
9. [ ] Nido skills are created or updated when needed (`.agents/rules/skill-authoring.md`).
10. [ ] Docs and rule files match the final implementation (`.agents/rules/instruction-maintenance.md`).
11. [ ] No debug files, temp dumps, or scratch files are left outside the worktree's `.scratch/`.
12. [ ] Remaining limitations or follow-ups are called out.

---

## Principle

> Evidence over assumptions. If you did not run the check, it is not verified.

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

Use the exact Bun version pinned in `package.json` on Linux, Windows, or macOS. The command runs `bun install --frozen-lockfile`, then runs four parts in order.

```text
checks:   bun run check (with NIDO_SKIP_BROWSER_TESTS=1 and NIDO_SKIP_WEB_UNIT_TESTS=1)
          → bun run version:check
          → git diff --check
web-unit: bun run test:web (with NIDO_SKIP_BROWSER_TESTS=1)
stories:  bun run test:web:stories --shard=1/2
          → bun run test:web:stories --shard=2/2
journeys: bun run test:e2e:all-sizes [--shard=<current>/<total>]
```

`bun run ci <part>…` runs only the parts you name, in the order above. Omit the names to run all four. Use `--shard` only with `journeys` alone, for example `bun run ci journeys --shard=1/3`.

GitHub Actions must use this command. Every push to a pull request, including a draft, starts CI. The separate `macOS` workflow skips both jobs on drafts.

| Jobs                                      | What they run                                                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `Check (Linux)`                           | `checks` and `web-unit`, then the root-only tests in a rootless container (see `tooling.md`, "CI Runners") |
| `Check (Windows)`                         | `checks`                                                                                                   |
| `Web unit tests (Windows)`                | `web-unit`                                                                                                 |
| `Check (macOS)`                           | `checks` on ready pull requests only                                                                       |
| `Web unit tests (macOS)`                  | `web-unit` on ready pull requests only                                                                     |
| `Story tests`                             | `stories` on Linux                                                                                         |
| `Journeys (1/3)` through `Journeys (3/3)` | One shard of `journeys` per Linux job                                                                      |

On pull requests, the `Check what the browser tests need` job runs `scripts/browser-test-changes.ts` for stories and journeys separately. Each check covers the entire diff. Changes confined to `apps/api/` can run journeys while skipping stories. Changes to Core files that Web imports can trigger both suites.

Changes confined to `docs/`, `.agents/`, or files named `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` or `README.md` anywhere in the repository skip both suites. When no changed file can affect a suite, GitHub skips its jobs (Story tests or all three journey shards) without assigning runners. The filter job explains each decision in its summary.

On pushes to `main`, the file filter never skips tests. If the pushed tree matches the merged pull request's head tree, `scripts/already-tested.ts` looks at the newest passing CI run for that head commit. It skips a group only if every job in it passed. The three Linux and Windows jobs count as one group, the story tests as another, and the three journey shards as a third. `main` never runs the macOS checks or reads their results. Each browser job must also have passed its `Run the tests` step. Keep that step name and the job names in sync with the script (`already-tested.integration.test.ts` checks them).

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

Don't run the full `bun run check` or `bun run ci` locally. The full run is slow, and its load can make `@nido/web` tests time out even on a clean `main`. Wait for all CI jobs that run to pass.

When the owner marks a draft ready, only the two macOS checks start. They also run when someone opens, reopens, or pushes to a ready pull request. Wait for both to pass on the latest commit before merging.

Report CI only once it has run.

A PR is also ready only when it merges cleanly into the latest `main`. Check it before calling it ready: `gh pr view <n> --json mergeable,mergeStateStatus`. If it conflicts, rebase it as `git-safety.md` ("Keeping a PR Branch Current") says.

If CI fails, fix it when the change caused it. If it's a known flaky test that has nothing to do with the change, rerun the failed job once (`gh run rerun <run-id> --failed`) and say so in the PR.

If GitHub cancels a macOS job after about 15m with no runner and no steps, let `.github/workflows/rerun-dropped.yml` retry it automatically. Don't rerun it manually before the third attempt.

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

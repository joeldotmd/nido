# Testing

## Purpose

Own test design, test value, fixtures, and test-layer choice.

`verification.md` decides which checks a task must run.

## Current Test Surface

```text
Core/API/MCP/CLI
→ Bun test (unit and integration)

Web
→ Vitest + Testing Library + happy-dom for component/unit behavior, with Mock Service Worker for API answers
→ Storybook + Vitest browser + Playwright/Chromium for story/browser behavior

End-to-end
→ Playwright journeys in e2e/, through the real Web app, API, Core and files on a throwaway sample Home
→ The opt-in, read-only `check:real-home` in e2e/real-home/, on your own Home
```

Use existing workspace tooling before adding another runner.

## Test Levels

Every test declares its level by its file name:

- `*.test.ts` / `*.test.tsx`: **unit**. One module or component, with no real files, network, or processes. Fakes are allowed.
- `*.integration.test.ts` / `*.integration.test.tsx`: **integration**. Real temporary folders, real Core behind the API, a real Git process, or real servers on a free port.
- `e2e/**/*.e2e.ts`: **end-to-end**. A user journey through the real Web app, API, Core and files.

Aim for about 70% unit, 20% integration and 10% end-to-end, by test count.

`bun run test:split` prints the split, and `bun run check` and CI run it too. The target band is:

- unit 60–80%;
- integration 15–30%;
- end-to-end 5–15%.

Outside the band, the check **warns and does not fail**. When it warns, say in your report:

- which level is outside the band;
- why, for the change you made;
- what you will do: add lower-level tests, or justify the difference.

Never write throwaway tests to move the numbers.

## No Mocks at the Lowest Layer

A feature isn't done until a test **without mocks** covers it at the lowest layer where it can break:

- a Core rule: a Core unit test, or an integration test on real files when files are involved;
- an API route: an integration test on a temporary Home through the real Core;
- a Web behavior that depends on real answers: an end-to-end journey, or at least one integration path through the real API.

Mocks and Mock Service Worker answers may add speed and edge cases on top. They never replace that test.

Every bug gets a regression test at the lowest layer that can catch it.

Sample data shared by `/demo`, Storybook and Web tests is generated from the sample Home through the real Core, and `bun run check` fails when it drifts.

Automated tests never use a real Nido Home unless they are explicitly told to (`bun run check:real-home`).

Tests find a Home only through `useTemporaryHome` from `@nido/core/testing`, never an environment variable.

Use `createSignedInApp` from `apps/api/src/testing/signed-in-app.ts` for API tests that need the program key. To test the sender check itself, use `createApiApp` with a temporary `accessFolder`.

Journey fixtures sign in the browser and give `request` the program key. For a separate context, use `signIn(context)` from the servers returned by `e2e/support/nido-servers.ts`. Use `pair()` to test the sign-in page and `programHeaders` for direct API calls. Check readiness at `/v1/health`.

## Test the Contract

High-value tests protect:

- domain invariants
- state transitions
- identity
- permissions/denials
- filesystem safety
- interruption/recovery
- sync conflict/reconciliation
- retrieval scope/provenance
- provider normalization/failure
- user interaction/accessibility
- real regressions

Avoid tests that merely mirror implementation shape.

## When to Add Tests

Check existing tests first. Add a test when it would catch a real regression that current tests miss. Focus on tricky behavior, permissions, filesystem safety, recovery, and integrations.

Don't write a test for every helper, component, or small edit. Usually skip new tests for styling or copy changes, trivial wrappers, config changes with no behavior change, and refactors already covered by tests. Still test changes that affect security, accessibility, or data safety.

Prefer adding cases to an existing test file. Avoid duplicate checks, tests of implementation details, and low-value variations. Test shared Core behavior in Core; don't repeat the same cases across API, MCP, CLI, and Web.

**Before creating a new test file, explain what behavior or regression it protects and why no existing test file can cover it.** If you can't explain both, extend an existing file or don't add the test.

Keep useful tests intact and follow `verification.md`. Web component stories still follow their own requirements; they aren't a reason to create extra automated tests.

## Lowest Layer That Proves It

```text
pure Core rule
→ unit test

filesystem/path/rename/symlink semantics
→ real temp-directory integration test

transport mapping
→ adapter/boundary test

React interaction
→ component test

critical end-to-end user journey
→ Playwright journey in e2e/

background job overlap/idempotency
→ runner test + persistence proof when needed
```

## Test at the Owner

The module that owns the rule gets strong coverage.

Consumers get enough integration proof to show they use the owner correctly.

Do not clone the same exhaustive suite into CLI/API/MCP/Web.

## Journeys at Each Screen Size

Every journey runs at desktop size. Tablet and phone sizes run only the journeys tagged `@layout`, written as `test(title, layout, body)` with `layout` from `e2e/support/fixtures.ts`.

Pass `layout` when **what the journey checks** changes with the screen's width, height or touch:

- the sidebar opens over the page, covers the tabs row, or opens and closes with a swipe;
- something fills or fits an area, such as a frame, an image, an SVG or a placeholder;
- the result depends on what fits on screen, such as scrolling to a heading in a short window, or Maximize;
- touch and drag behavior.

Getting there through the sidebar doesn't count on its own: `openSidebar()`, `openInExplorer()` and `closeSidebarOverlay()` (`e2e/support/workspace.ts`) already handle both layouts. Ask: "would this fail only at a narrow size?" If yes, pass it `layout`.

One-time tips start as already seen in every journey, so none covers what a journey checks. A journey about a tip turns that off with `test.use({ tipsSeen: false })`.

Journeys run on several Playwright workers at once, each with its own sample Home (`NIDO_E2E_WORKERS`, or else `NIDO_TEST_WORKERS`, `e2e/playwright.config.ts`). A worker keeps its Home for every file it runs, so journeys in different files can share one Home: each journey changes only items no other journey uses, in any file.

## Filesystem Tests

Fakes are useful for deterministic unit cases.

They do not prove:

- symlinks
- permissions
- real rename behavior
- path types
- atomic replacement
- cross-device behavior

Use real temporary directories for those contracts.

Make a test's Git repository with `writeGitRepository` from `@nido/core/testing`, not `git init`. Every Git process is slow on Windows. Run Git in a test only when the test needs what it does, such as `git add`.

## Child Process Tests

When a test waits on a child process's output, await the promise first, then check the value. Don't write `await expect(promise).rejects` or `.resolves` while the promise is still pending. On Windows, Bun 1.4.2 didn't read the child's pipes while it waited for one of those, so the answer never arrived and the test timed out.

## Provider Tests

Normal deterministic tests do not hit live providers.

Use validated representative fixtures and fake/mock provider boundaries.

Live checks require explicit authorization, safe credentials, and bounded request counts.

## Regression Fixes

When practical:

1. reproduce the bug;
2. protect the real owner with a regression test;
3. apply the fix;
4. prove corrected behavior.

## Fixtures

Keep fixtures minimal, deterministic, readable, and sanitized.

Do not copy private user content into tests.

## Time/Randomness

Use fake time and deterministic IDs/randomness when the contract allows it.

Avoid real sleeps for logic that can be advanced deterministically.

## Test Count/Coverage

Test count is not a quality metric on its own. The level split is a guide, not a target.

Coverage is diagnostic, not a target to game.

## Principle

Test meaningful behavior at the owner, using the lowest layer that proves the contract.

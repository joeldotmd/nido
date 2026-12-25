# Runtime and Tooling Rules

## Purpose

Bun is Nido's primary JavaScript/TypeScript runtime, package manager, workspace manager, test runner, and build tool.

Use the exact Bun version pinned by `packageManager` in the root `package.json`.

Tooling supports the architecture; it does not define the architecture.

## Package Management

Use Bun for all package and workspace operations:

```bash
bun install
bun add <package>
bun remove <package>
bun update
```

Do not introduce npm, pnpm, Yarn, or their lockfiles.
Never manually edit `bun.lock`.
For package-specific dependencies, target the owning workspace (`--cwd <workspace-path>`).
Use `workspace:*` for internal workspace dependencies.

`overrides` in the root `package.json` holds back a dependency's dependency to an older release, because the newest one was published too recently. Today it pins `seroval` and `seroval-plugins` (used by TanStack Router) at 1.6.12, and for Mock Service Worker the `@inquirer` prompt packages, `@mswjs/interceptors`, `tldts-core`, and `set-cookie-parser` under `headers-polyfill` only, since the API's Fastify packages use 2.x. For Tiptap it pins `prosemirror-changeset`, `prosemirror-schema-list`, `prosemirror-transform`, `prosemirror-view`, and `linkifyjs`. For `@fastify/static` it pins `content-disposition` under it only. For `@fastify/multipart` it pins `@fastify/busboy`. For `music-metadata` it pins `strtok3` and `@tokenizer/inflate`. For `streamdown` (the chat reply's Markdown) it pins `marked` under it only, since Monaco uses 14.x, and `rehype-harden`, `hast-util-raw` and `hast-util-to-parse5`. For the SQL parser copy's test it pins `@codemirror/view` (under `@codemirror/lang-sql`). For `@streamdown/code` (code colors for languages CodeMirror lacks) it pins `shiki` at 4.6.0, which holds back the `@shikijs` packages with it; drop it after 2026-12-21, when 4.6.1 is 14 days old. Drop an entry once the newest release its dependents accept has been out at least 14 days. Packages released together stay on the same release: the two `seroval` packages, and the `@inquirer` packages, which `@inquirer/confirm` 6.3.4 requires together.

Exception to the 14 days: a newer release that fixes a bug breaking Nido's features, tests, or CI may be adopted early. The commit that adopts it names the bug and links the upstream fix.

Exception to the 14 days: the Agent Client Protocol package `@agentclientprotocol/sdk` may be adopted as soon as a release is out.

### Patched dependencies

Patch a dependency with `bun patch` (`patchedDependencies` in the root `package.json`, patch files in `patches/`) only to fix a bug. Keep the patch as small as possible, and drop it once upstream ships a fix.

Patched today: `micromark-util-edit-map` 1.0.0 and `micromark-extension-gfm-autolink-literal` 2.1.0.

When `packages/core/src/content/markdown/micromark-patch.integration.test.ts` fails because micromark, `micromark-util-edit-map` or `micromark-extension-gfm-autolink-literal` changed version:

1. Remove that package's patch and run the file without it.
2. If the patch's linear-work test passes, delete the patch and its tests for good.
3. Otherwise, redo the patch for the new version.

## Runtime

Use Bun to execute TypeScript directly. Do not add `ts-node` or extraneous runtimes.

## Architectural Frameworks

Nido deliberately uses:

- Fastify for the HTTP/API server
- React for Web
- MCP for agent protocol integration

Do not replace these with lower-level built-ins without an explicit architectural decision. (In particular, do not replace Fastify with raw `Bun.serve()` handlers).

## Runtime APIs

Runtime-specific APIs may be used when they are a good fit and preserve package boundaries:

- `Bun.file` / `Bun.write`
- `Bun.$` (subprocess calls)
- environment loading
- `bun:sqlite` when persistence design calls for SQLite

Do not force runtime-specific APIs into `packages/core` when portable TypeScript is equally clear.

## Environment

Bun loads `.env` files automatically. Do not add `dotenv` without a concrete requirement. Never commit secrets.

## Testing

Use Bun's built-in test runner by default (`bun test`). Playwright runs the end-to-end journeys in the root `e2e/` folder.

Do not introduce Jest or Vitest at the root level without an unmet requirement. Package-level test tooling (such as Vitest for React component/DOM testing in `apps/web`) is permitted when local requirements justify it.

## Build Tooling

Prefer Bun's build capabilities when they satisfy package requirements. Web-specific tooling (such as Vite) may be selected deliberately for the React client.

## Formatting and Git Hooks

Pre-commit hooks run Prettier on staged supported files through Husky + lint-staged.
Run `bun run format` to format the repository or `bun run format:check` to check formatting.

## Current Repository Tooling

Current root tooling also includes:

- Prettier
- `prettier-plugin-tailwindcss`
- Husky
- lint-staged
- commitlint
- `@playwright/test` (end-to-end journeys in `e2e/`)
- GitHub Actions CI

GitHub Actions and local CI parity share one repository-owned entrypoint:

```bash
bun run ci
```

Do not duplicate the install/check sequence independently in workflow YAML. `scripts/ci.ts` owns the canonical sequence and verifies the exact Bun version plus supported-platform parity before executing it. CI runs its `checks` part on Linux and Windows for every pull request, drafts included, and its browser test parts (`stories`, `journeys`) on Linux only. `Check (macOS)` runs only on a pull request that's ready for review, and on pushes to `main`: a draft skips it, and it shows as skipped, not failed. The only self-hosted Mac is slow (about 25m a job), and running it on every draft push backed its queue up for hours. Taking a pull request out of draft (`ready_for_review`) starts a new run with only `Check (macOS)`.

### CI Runners

While the repository is private, Linux, Windows and macOS jobs run on self-hosted runners, so they cost no GitHub minutes. When it's public, or for a pull request from a fork, they run on GitHub's runners instead, so nobody outside can run code on the self-hosted machines.

| Jobs                                                                                     | Private repository, own pull requests    | Public repository or fork |
| ---------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------- |
| `Check what the pull request tested`, `Check (Linux)`, `Check what the story tests need` | `[self-hosted, linux-ci]`                | `ubuntu-latest`           |
| `Story tests`, `Journeys`                                                                | `[self-hosted, linux-ci, linux-browser]` | `ubuntu-latest`           |
| `Check (Windows)`                                                                        | `[self-hosted, windows-ci]`              | `windows-latest`          |
| `Check (macOS)`                                                                          | `[self-hosted, macos-ci]`                | `macos-latest`            |
| `Save caches` (pushes to `main` that skip the checks)                                    | Doesn't run                              | All three                 |

A repository variable set to `true` moves one OS's jobs to GitHub's runner in the private repository too, for example while its self-hosted runner is down. Unset or any other value keeps the self-hosted runner. Change the variables in the repository's settings, not in the workflow.

| Variable               | Jobs it moves                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `CI_LINUX_ON_GITHUB`   | `Check what the pull request tested`, `Check (Linux)`, `Check what the story tests need`, `Story tests`, `Journeys` to `ubuntu-latest` |
| `CI_WINDOWS_ON_GITHUB` | `Check (Windows)` to `windows-latest`                                                                                                  |
| `CI_MACOS_ON_GITHUB`   | `Check (macOS)` to `macos-latest`                                                                                                      |

`Save caches` still doesn't run in the private repository, so a pull request on a moved OS can start without `main`'s caches. Steps meant only for self-hosted machines check `runner.environment == 'self-hosted'`, so they skip on a moved job.

Only one self-hosted Linux runner has the `linux-browser` label, so the browser jobs (`Story tests` and `Journeys`) wait for it and run one at a time: both Linux runners share one machine, and two browser jobs at once starve its CPU and time out. Story tests also fail often beside another job: their waits run out. GitHub never cancels a job that's waiting for a runner. Don't use a `concurrency` group for this: it keeps only one pending job and cancels the older ones. A browser job can still share the machine with a check job, so give its time limit room for that.

Job code must work on both kinds of runner:

- Self-hosted runners keep their state between jobs. `actions/checkout` cleans the workspace, and the runner empties `runner.temp` before each job, so write only to those two. `.github/actions/check` points `TMPDIR`/`TEMP`/`TMP` at `runner.temp`.
- One exception is the runner cache: on self-hosted runners, Bun's download cache and Playwright's browsers live in `nido-ci` in the runner user's cache folder (`$XDG_CACHE_HOME` or `~/.cache` on Linux, `~/Library/Caches` on macOS, `%LOCALAPPDATA%` on Windows). Runners on one machine share it. Touch it only through `scripts/runner-cache.ts`, which cleans it. Change its limits in `limits` in that script, nowhere else. Don't delete it manually while a job runs.
- On GitHub's runners, both caches go in `runner.temp` and are restored with `actions/cache`. Don't run the checks on `main` again to save caches: `Save caches` does that.
- Several jobs can share one machine. Pick free ports; never assume a fixed one. Browser jobs run one at a time, but a browser job can still share the machine with a check job.
- On the self-hosted Linux runners, `.github/actions/check` sets `NIDO_TEST_WORKERS`: a CI part that adds a test runner must make it read the variable, as `apps/web/src/test/test-workers.ts` and `e2e/playwright.config.ts` do.
- `.github/actions/check` installs Bun and Node 24. Vitest needs Node: on Bun, MSW can't intercept requests. The journeys run their Web server on Node too: on Bun 1.4.2, Vite's server dies under load with "write after end" (fixed in Bun 1.4.3).
- `Check (Linux)` runs the tests that only run as root in a rootless Podman container (`scripts/root-tests.ts`): root inside, the runner's own account outside, so no runner needs sudo. Every Linux runner needs Podman, uidmap, and subuid and subgid ranges for its account. Before relying on GitHub's Ubuntu runners for this step, confirm it passes there. The container uses Bun's image at the `packageManager` version. Podman keeps it in the runner account's storage between jobs, the second exception to writing only to the workspace and `runner.temp`. When a test file gets a root-only test, add it to `rootTestFiles` in that script. Every test in a listed file must run on Linux as root: a skip there, even a `test.todo`, fails the step.
- Keep each Bun test under Bun's 5s default limit when you run it locally. CI's self-hosted runners get 15s (`BUN_OPTIONS=--timeout=15000` in `Check (Linux)`, `Check (macOS)` and `Check (Windows)`) only because the Mac and the Windows PC are slow and the Linux machine is shared; don't rely on it.

ESLint is not currently part of Nido's root tooling.

Formatting, typechecking, linting, testing, and build verification are separate concerns. Do not use Prettier
as a substitute for lint/type rules.

When adding linting, verify compatibility with the repository's current TypeScript version before adopting a
typed ESLint stack. Do not downgrade or destabilize TypeScript solely to add linting without an explicit decision.

## Dependency Principle

Minimize dependencies, but do not sacrifice architecture, maintainability, correctness, security, or readability just to reduce package count.

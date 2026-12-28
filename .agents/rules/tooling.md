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

`overrides` in the root `package.json` holds back a dependency's dependency to an older release, because the newest one was published too recently. Today it pins `seroval` and `seroval-plugins` (used by TanStack Router) at 1.6.12, and for Mock Service Worker the `@inquirer` prompt packages, `@mswjs/interceptors`, `tldts-core`, and `set-cookie-parser` under `headers-polyfill` only, since the API's Fastify packages use 2.x. For Tiptap it pins `prosemirror-changeset`, `prosemirror-schema-list`, `prosemirror-transform`, `prosemirror-view`, and `linkifyjs`. For `@fastify/static` it pins `content-disposition` under it only. For `@fastify/multipart` it pins `@fastify/busboy`. For `music-metadata` it pins `strtok3` and `@tokenizer/inflate`. For `streamdown` (the chat reply's Markdown) it pins `marked` under it only, since Monaco uses 14.x, and `rehype-harden`, `hast-util-raw` and `hast-util-to-parse5`. It pins `@codemirror/view` across the repo, including `@codemirror/lang-sql` for the test of the SQL parser copy. Web pins the same version directly for Source mode. Drop an entry once the newest release its dependents accept has been out at least 14 days. Packages released together stay on the same release: the two `seroval` packages, and the `@inquirer` packages, which `@inquirer/confirm` 6.3.4 requires together.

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

Bun reads `bunfig.toml` and `.env` files from its working folder by default. It also uses `paths` in `tsconfig.json` or `jsconfig.json` from that folder or a parent folder to find the entry file. When Nido starts Bun where someone else could supply those files, pass `--no-env-file` and point both `--config` and `--tsconfig-override` at the platform's null device.

Do not add `dotenv` without a concrete requirement. Never commit secrets.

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

Keep the install and check sequence in `scripts/ci.ts`. It checks the platform and exact Bun version before running any commands. On every pull request, including drafts, GitHub runs `checks` and `web-unit` on Linux and Windows. The separate `macOS` workflow runs both parts only on ready pull requests. Only Linux runs `stories` and `journeys` (see `verification.md` for when they run).

### CI Runners

Every job runs on a GitHub-hosted runner. When you add or change a job, follow these rules.

- Keep the Bun and Playwright caches in `runner.temp` and restore them with `actions/cache`. The `Save caches` jobs populate caches for new branches on Linux and Windows when `main` skips the platform checks, and on macOS after every merge.
- Pick free ports. Several journey workers start their own servers at the same time.
- CI leaves `NIDO_TEST_WORKERS` unset. Make new test runners honor this manual limit, as `apps/web/src/test/test-workers.ts` and `e2e/playwright.config.ts` do.
- `.github/actions/check` installs Bun and Node 24. Vitest needs Node: on Bun, MSW can't intercept requests. The journeys run their Web server on Node too: before Bun 1.4.3, Vite's server died under load with "write after end". Keep the journeys’ Web server on Node until it has been tested under load on Bun 1.4.5.
- `Check (Linux)` runs root-only tests in a rootless Podman container (`scripts/root-tests.ts`). The runner needs Podman, `uidmap`, and subordinate UID and GID ranges for its account. That account maps to root inside the container, which uses the Bun image pinned by `packageManager`. Add files with root-only tests to `rootTestFiles`. Every test in a listed file must run as root on Linux. Even a `test.todo` fails the step.
- Keep Bun tests within the default 5s per test. CI uses the same default.

ESLint is not currently part of Nido's root tooling.

Formatting, typechecking, linting, testing, and build verification are separate concerns. Do not use Prettier
as a substitute for lint/type rules.

When adding linting, verify compatibility with the repository's current TypeScript version before adopting a
typed ESLint stack. Do not downgrade or destabilize TypeScript solely to add linting without an explicit decision.

## Dependency Principle

Minimize dependencies, but do not sacrifice architecture, maintainability, correctness, security, or readability just to reduce package count.

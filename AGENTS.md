# Nido Development Guide

## Purpose

You'll find the detailed rules in `.agents/rules/`.

## Instruction Order

Before making changes:

1. Follow this document.
2. Read the `.agents/rules/*.md` files relevant to the task.
3. Read the nearest package `AGENTS.md` and `README.md` if present.
4. Check approved specs and architecture decisions before making product changes. See `.agents/rules/product-authority.md` ("The User Decides").
5. Follow local code and test patterns.

If rules or specs conflict, surface the conflict. If the authoritative source isn't clear, ask — don't guess.

**Before changing `AGENTS.md` or `.agents/rules/`, read `.agents/rules/instruction-maintenance.md` ("What Belongs in Agent Instructions").**

## Repo Structure

```text
apps/
├── api/                 → Fastify API adapter
├── chats/               → Chats service: runs the Chats engine on a local socket
├── daemon/              → Persistent filesystem reconciliation worker/service
├── mcp/                 → MCP server over stdio for reading, creating, editing, and moving files
├── cli/                 → CLI client binary
└── web/                 → Web UI client (React + Vite)
packages/
├── chats/               → Chats: chatting with coding agents over ACP
├── core/                → Core domain logic, state, and shared types
└── ui/                  → Nido's design tokens, basic components and icon component, shared by Web and the Chats screens
e2e/                     → Playwright journeys on a throwaway sample Home, and an opt-in check of your real Home
```

_Refer to `.agents/rules/repo-structure.md` for package boundaries, exports, and placement rules._

## Canonical Commands

| Task                      | Command                                      |
| ------------------------- | -------------------------------------------- |
| GitHub CI parity          | `bun run ci`                                 |
| Some parts of CI          | `bun run ci <part>…` (see `verification.md`) |
| Full check (CI runs it)   | `bun run check`                              |
| Check formatting          | `bun run format:check`                       |
| Format repository         | `bun run format`                             |
| Install dependencies      | `bun install`                                |
| Run all tests             | `bun run test`                               |
| Run targeted test         | `bun test packages/core`                     |
| Print the test split      | `bun run test:split`                         |
| End-to-end journeys       | `bun run test:e2e` (desktop size)            |
| Journeys at every size    | `bun run test:e2e:all-sizes`                 |
| Check your real Home      | `bun run check:real-home` (read-only)        |
| Measure large Pages       | `bun run measure:large-page`                 |
| Measure long chats        | `bun run measure:long-chat`                  |
| Time Nest lists           | `bun run measure:lists` (read-only)          |
| Time opening things       | `bun run measure:load`                       |
| Check the demo answers    | `bun run demo-answers:check`                 |
| Rewrite the demo answers  | `bun run demo-answers`                       |
| Run typecheck             | `bun run typecheck` (or `bunx tsc --noEmit`) |
| Dev mode                  | `bun run dev` (or `bun --filter <pkg> dev`)  |
| Build all                 | `bun run build`                              |
| Web dev server            | `bun run dev:web`                            |
| Local API dev server      | `bun run dev:api`                            |
| Chats service by hand     | `bun run dev:chats`                          |
| Open a 3,000-turn chat    | `bun run long-chat` (throwaway Home)         |
| Web tests                 | `bun run test:web`                           |
| Web test watch            | `bun run test:web:watch`                     |
| Web story tests           | `bun run test:web:stories`                   |
| Web Storybook             | `bun run storybook:web`                      |
| Web Storybook build       | `bun run build:storybook:web`                |
| Pictures of stories       | `bun run shots <folder>`                     |
| Compare two picture runs  | `bun run shots:compare <before> <after>`     |
| Web typecheck             | `bun run typecheck:web`                      |
| Web production build      | `bun run build:web`                          |
| Web preview               | `bun run preview:web`                        |
| Serve the built Web app   | `bun run start` (after `bun run build:web`)  |
| Web verification          | `bun run check:web`                          |
| Add dependency to package | `bun add <pkg> --cwd <workspace-path>`       |
| Check app versions        | `bun run version:check`                      |
| Bump app versions         | `bun run version:bump <patch\|minor\|major>` |

_Pre-commit hooks run Prettier on staged supported files through Husky + lint-staged._

`.agents/rules/verification.md` ("Local and GitHub Verification") says which checks to run in your worktree and how `bun run ci` gates the pull request on GitHub.

`.agents/rules/git-safety.md` ("Worktrees") says where to work on a branch and how to set up its worktree.

`bun run dev` also runs this copy's background monitor with `bun --watch`. Don't stop or reinstall the `nido-daemon` service around it: the installed monitor comes back by itself when the dev build stops. Only a monitor that can't pause is stopped and stays stopped; bring it back with `nido daemon install`, run from the copy of Nido it should use.

`bun run check` is the full repository check that CI runs; `verification.md` says what to run locally instead. It runs formatting checks, typechecking, tests, the demo answers check, the test split, builds, and the end-to-end journeys at desktop size. `.agents/rules/testing.md` ("Test Levels") says how the test split counts tests and what its warning means.

The local API listens on `--port`, else `NIDO_API_PORT` (default `3001`) and uses the Home saved by `nido setup` or `nido home use`. `NIDO_TRUSTED_HOSTS` is the owner's configuration; see `.agents/rules/authentication-authorization.md`.

## Rule Routing

| When the task involves                                                                      | Read                                                                     |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Package ownership, dependency direction, domain boundaries, API/MCP/client responsibilities | `.agents/rules/architecture.md`                                          |
| Repository/package layout and ownership                                                     | `.agents/rules/repo-structure.md`                                        |
| Bun runtime, dependencies, workspaces, scripts, build/test tooling                          | `.agents/rules/tooling.md`                                               |
| Product/app versions, SemVer, version domains, and version bumps                            | `.agents/rules/versioning.md`                                            |
| TypeScript types, schemas, compiler behavior, external data boundaries                      | `.agents/rules/typescript.md`                                            |
| Who decides (the user), product behavior, user/agent flows, architecture/spec authority     | `.agents/rules/product-authority.md`                                     |
| Editing files, dependencies, generated output, Git/worktree safety                          | `.agents/rules/change-discipline.md`                                     |
| Planning/reviewing feature splits, commits, PRs, and branch dependencies                    | `.agents/rules/change-discipline.md`, `.agents/rules/commits-and-prs.md` |
| Testing, typechecking, runtime checks, completion claims                                    | `.agents/rules/verification.md`                                          |
| Nested/package `AGENTS.md` files and inheritance                                            | `.agents/rules/agent-inheritance.md`                                     |
| Instruction freshness, doc sync, and maintenance                                            | `.agents/rules/instruction-maintenance.md`                               |
| New or changed user workflows and agent-flow parity                                         | `.agents/rules/agent-flow-parity.md`                                     |
| Creating or changing Nido agent skills                                                      | `.agents/rules/skill-authoring.md`                                       |
| Module/file responsibility, decomposition, god-file prevention                              | `.agents/rules/modularity.md`                                            |
| Existing code/dependency/component/schema reuse                                             | `.agents/rules/reuse.md`                                                 |
| Code/doc quality, minimalism, and anti-slop review                                          | `.agents/rules/quality.md`                                               |
| Documentation/rule wording and tone                                                         | `.agents/rules/writing-style.md`                                         |
| Interface titles, labels, descriptions, section and category names                          | `.agents/rules/writing-style.md`                                         |
| Human-facing CLI output, type labels, alignment, and icons                                  | `.agents/rules/cli-output.md`                                            |
| CLI command names, areas, services and renames                                              | `.agents/rules/cli-commands.md`                                          |
| Instruction applicability across roots/packages/runtime assets                              | `.agents/rules/instruction-scope.md`                                     |
| Test design, fixtures, and test-layer choice                                                | `.agents/rules/testing.md`                                               |
| Git staging, commits, branches, remotes, and worktrees                                      | `.agents/rules/git-safety.md`                                            |
| Commit messages, PR titles, and PR descriptions                                             | `.agents/rules/commits-and-prs.md`                                       |
| Privacy, secrets, sensitive content, data exposure, the user's details in the repository    | `.agents/rules/privacy-security.md`                                      |
| Authentication, authorization, ownership, protected operations                              | `.agents/rules/authentication-authorization.md`                          |
| Agent capability grants, scopes, confirmations, and revocation                              | `.agents/rules/agent-permissions.md`                                     |
| Filesystem paths, symlinks, user-data mutation, destructive file operations                 | `.agents/rules/filesystem-safety.md`                                     |
| Stable IDs, names, paths, and object identity                                               | `.agents/rules/identity.md`                                              |
| Persistence, durable reads/writes, schemas, migrations                                      | `.agents/rules/data-access.md`                                           |
| Audit, provenance, interruption, rollback, and recovery                                     | `.agents/rules/audit-recovery.md`                                        |
| Caches, indexes, projections, derived/materialized state                                    | `.agents/rules/caching.md`                                               |
| Exact/semantic retrieval, context composition, provenance                                   | `.agents/rules/retrieval.md`                                             |
| Sync, replication, conflicts, deletion propagation, offline behavior                        | `.agents/rules/sync.md`                                                  |
| External providers, connectors, retries, rate limits, response validation                   | `.agents/rules/external-integrations.md`                                 |
| Scheduled/background work, the background monitor, idempotency, checkpoints, overlap        | `.agents/rules/background-jobs.md`                                       |
| Logging, metrics, diagnostics, health, correlation                                          | `.agents/rules/observability.md`                                         |
| Runtime/build/retrieval/client performance                                                  | `.agents/rules/performance.md`                                           |
| React/UI component ownership and presentation state                                         | `.agents/rules/components.md`                                            |
| Accessibility, keyboard, focus, semantics, reduced motion                                   | `.agents/rules/accessibility.md`                                         |

Multiple rules may apply.

## Always-On Constraints

- **Use Bun**: Do not introduce npm, pnpm, Yarn, or extra lockfiles. Never manually edit `bun.lock`.
- **Keep Core pure**: `packages/core` must not import server or client code. Keep adapters thin.
- **Keep modules focused**: Never create god-files. Decompose by responsibility into focused sibling modules (`.agents/rules/modularity.md`).
- **Reuse existing capabilities**: Search for existing code, schemas, utilities, and dependencies before writing parallel logic (`.agents/rules/reuse.md`).
- **No duplicate business logic**: Implement Nido rules once in Core; don't re-write them across API, MCP, CLI, and Web.
- **Strict TypeScript**: Avoid `any`. Use strict types and schema validation at boundaries.
- **Smallest correct change**: Reuse existing helpers and types. Don't add speculative abstractions or dependencies.
- **Preserve working state**: Preserve unrelated user changes and dirty working state.
- **Preserve comments & context**: Never strip comments, JSDoc, or docs as incidental cleanup.
- **Don't skip safety**: Never remove validation, accessibility, auth, or data-loss guards to make diffs smaller.
- **Protect secrets & user data**: Never log or commit secrets, tokens, keys, or private user files.
- **Protect user repos**: Never move, rename, or delete repositories or user-owned data without explicit authorization.
- **Keep scratch in your worktree**: Every file you make only to do the work goes in your worktree's `.scratch/`, never outside it (`.agents/rules/change-discipline.md`, "Temporary Work").
- **Human & agent parity**: Humans and AI agents are both first-class Nido users. If a feature works for humans in CLI/Web, define and support the authorized agent flow too.
- **Code isn't product spec**: Check approved decisions when changing core behavior.

## Current State vs. Target Direction

Rules may define both:

- **Current State** — factual claims about what exists in the repository today.
- **Target Direction** — approved constraints that future implementation must work toward.

Do not describe target infrastructure as already implemented. Do not avoid defining an important engineering
constraint merely because its subsystem has not landed yet.

See `.agents/rules/product-authority.md` and `.agents/rules/instruction-maintenance.md`.

## Instruction Freshness

Instructions must describe the repo as it actually exists today.

If a deliberate change makes any rule, command, path, or doc stale, update it in the same change. If updating it is outside active scope, flag the stale section clearly before calling work done.

_Refer to `.agents/rules/instruction-maintenance.md` for triggers and maintenance rules._

## Completion Checklist

Before calling work complete:

1. Follow `.agents/rules/verification.md` (run typechecks, tests, and runtime checks).
2. Check `.agents/rules/instruction-maintenance.md` (ensure no stale docs/rules).
3. For new user workflows, check `.agents/rules/agent-flow-parity.md`.
4. Apply `.agents/rules/quality.md` (anti-slop and minimalism pass).
5. Report any checks you couldn't run.

## Guiding Principle

Keep Core authoritative, interfaces thin, behavior shared, instructions current, and changes small.

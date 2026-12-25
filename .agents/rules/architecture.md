# Architecture Rules

## Purpose

Implement shared Nido domain behavior in Core; keep API, MCP, CLI and Web as thin adapters.

## Core Boundary

Build Nido capabilities once in `packages/core`.

Fastify, MCP, CLI, and Web are thin apps/adapters around Core.

```text
                           packages/core
                                 ↑
             ┌──────────────┬────┴─────────┬──────────────┐
             │              │              │              │
          apps/api       apps/mcp       apps/cli       apps/web
```

### Dependency Direction

```text
apps/* → packages/*
packages/* ↛ apps/*
```

Apps can depend on packages. Packages never depend on app implementation.

Core stays pure and never imports from `apps/*`.

## Human and Agent Parity

Humans and AI agents are both first-class Nido users.

Core capabilities like Nest creation, project setup, repo registration, and context retrieval must share the same:

- domain logic and validation
- object identity and auth rules
- state transitions
- audit and recovery behavior

CLI, Web, API, and MCP can expose different interfaces, but they must use the same underlying logic.

See `.agents/rules/agent-flow-parity.md`.

## Keep Adapters Thin

Keep these layers thin:

- Fastify routes
- MCP tool handlers
- CLI command handlers
- React components

Adapters translate external input into Core operations and map results back out.

Do not put domain business logic in adapters.

## Internal Modularity and Reuse

Keep files focused inside every app and package.

Do not let entry points, orchestrators, routes, components, or services become dumping grounds for nearby behavior.

Domain behavior should have one owner. Reuse Core or the right shared capability instead of rewriting the same rule in adapters.

See:

- `.agents/rules/modularity.md`
- `.agents/rules/reuse.md`

## State Authority

Keep one source of truth.

If Nido generates secondary/materialized views, such as planning Markdown files, synchronize them through a dedicated Core service with clear reconciliation rules.

Do not maintain fragile copies of the same state in two places.

## Persistent and Derived State Boundaries

As persistence, sync, retrieval, indexing, and background automation grow, keep their authority explicit:

- durable domain mutations go through an owned Core/application capability
- caches, indexes, embeddings, generated views, and projections are derived unless explicitly declared otherwise
- derived state identifies its authoritative source and rebuild/reconciliation path
- adapters and background workers do not become a second policy layer

See:

- `.agents/rules/data-access.md`
- `.agents/rules/caching.md`
- `.agents/rules/retrieval.md`
- `.agents/rules/sync.md`
- `.agents/rules/audit-recovery.md`

## Paths Are Locations, Not Identity

Never use these as permanent identity:

- filenames
- directory paths
- display titles
- slugs

Moving or renaming something must not accidentally create a new object.

## Keep Core Portable

Bun is the repo runtime, but keep `packages/core` portable TypeScript.

Do not use Bun-specific globals in Core when standard TypeScript is just as simple and testable.

## Dependency Discipline

Write direct, obvious code.

Do not build:

- generic provider frameworks before real providers exist
- compatibility layers nobody asked for
- one-line wrapper helpers with one caller
- duplicate type contracts across packages
- adapter-specific domain models

Extract shared abstractions when there is a second real implementation or a clear architectural boundary.

## Security & Trust

Keep auth, privacy, destructive-action guards, provenance, and audit rules in authoritative Core/application logic.

Transport layers can add boundary checks, but they do not define domain policy.

Never give a client extra authority just to make implementation easier.

---

## Principle

> Core owns the rules. Adapters stay thin. State has one truth.

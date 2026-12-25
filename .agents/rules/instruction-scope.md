# Instruction Scope

## Purpose

Define which Nido instructions apply to a task.

## Start From the Active Checkout

Use the root `AGENTS.md` and `.agents/` files from the repository/worktree you are actually operating in.

Do not borrow another worktree's instructions as though they were local.

## Resolution Order

For non-trivial work:

1. direct task instructions
2. active checkout root `AGENTS.md`
3. relevant subject rules in `.agents/rules/`
4. nearest package `AGENTS.md`/README
5. relevant repository skill/procedure when implemented
6. current approved product/architecture authority
7. task plan/spec
8. current implementation/tests

## Rules Apply by Behavior

A file path alone does not determine the rules.

Examples:

```text
MCP tool writing files
→ agent permissions + auth + filesystem safety + audit

Web screen triggering sync
→ components + accessibility + sync + permissions

background semantic reindex
→ retrieval + caching + background jobs + observability
```

## Repository vs Installed Runtime Assets

Source repository:

```text
AGENTS.md
.agents/
```

Installed Nido Home:

```text
<nido-home>/.nido/agents/
```

Repository instructions govern engineering work in the source checkout.

Installed runtime assets govern supported user/agent behavior in a Nido installation.

Do not merge the two authority layers conceptually.

## Archives, Generated Trees, Vendor Code

Do not infer active rules from:

- archives
- generated output
- node_modules
- copied source packets
- backup directories
- stale worktrees

## Principle

Use the active checkout's root contract plus every rule that applies to the behavior, not merely the file location.

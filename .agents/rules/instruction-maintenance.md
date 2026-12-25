# Instruction Maintenance

## Purpose

Docs and rules are part of the codebase. Don't leave instructions describing paths, commands, dependencies, or architectures that aren't true anymore.

## When Do Docs Go Stale?

Check and update rules whenever you deliberately change:

- folder, package, or workspace structure
- dependency directions or package ownership
- runtime tools, scripts, or build/test commands
- config file locations or generated-file behavior
- Fastify / MCP / CLI / Web responsibilities
- TypeScript conventions, types, or verification commands
- human or agent workflows, skills, or instruction inheritance
- product authority, specs, or any explicitly documented repository invariant

**The Golden Question**: _Does the repo still work the way the docs say it works?_

## What to Do When Rules Go Stale

1. Spot every affected rule or doc.
2. Update the owning instruction in the **same change**, following [What Belongs in Agent Instructions](#what-belongs-in-agent-instructions).
3. Keep the edit scoped to what actually changed — don't rewrite unrelated docs.
4. If updating docs is outside your current task scope, flag the stale section clearly before finishing.

## What Belongs in Agent Instructions

`AGENTS.md` files and `.agents/rules/` are read by every agent session, so they hold only what changes how an agent must work. Before adding or keeping a line, ask: _would an agent make a mistake without this line?_ If not, it doesn't belong here.

**Belongs:**

- Rules and standards: what to always or never do, conventions to follow, and the reason when it isn't obvious.
- Commands agents run, and the environment they need for them.
- Where things live, when the code doesn't make it obvious.
- Current-state facts only when an agent would otherwise assume something wrong (for example "no semantic index exists yet"), labeled as in [Current State vs. Target Direction](#current-state-vs-target-direction).

**Doesn't belong, and where it goes instead:**

- Feature descriptions and changelogs ("the API now serves settings"): the code, its comments and the commit history.
- How a component or module works: code comments and docs (JSDoc/TSDoc), or its Storybook docs.
- Setup advice for the owner or users (environment files, domains, tunnels, which addresses to trust): `docs/development.md`, and later Nido's public docs.
- Plans, decisions and their history: outside the repository.

**One authority per rule.** State each rule in one file only. Other files link to it instead of repeating it. The root `AGENTS.md` points to rule files; it doesn't restate them.

**"Keep docs true" means fixing lines that became false.** When a change makes an instruction wrong, fix that instruction with the smallest edit. It doesn't mean adding a description of the new code. When in doubt, shorten or remove instead of adding.

## Ship Code and Docs Together

Keep code and its governing docs in the same change whenever practical:

```text
Add, move, rename, or delete apps/packages → update .agents/rules/repo-structure.md & AGENTS.md
Add new test command → update .agents/rules/verification.md & AGENTS.md
Add new user workflow → update .agents/rules/agent-flow-parity.md & skill
```

Some rules, and the PR template's sections, have a copy in `.kody/rules/` for the PR reviewer. When you change one, update its copy in the same commit.

## Current State vs. Target Direction

Current-state claims must describe what actually exists today.

Rules may also define **Target Direction** before the subsystem is fully implemented when the constraint is
an approved engineering/product direction that future work must follow.

Label the distinction clearly.

Good:

```text
Current State
No semantic index is implemented yet.

Target Direction
When semantic indexing is introduced, the index is derived state and must be rebuildable from authorized source content.
```

Do not document an unapproved idea as policy, and do not describe target infrastructure as already implemented.

## Before You Call Work Done

Ask yourself:

> _"Did this change make any command, path, type, skill, or architecture statement in `AGENTS.md` or `.agents/rules/` stale?"_

If yes, fix it or flag it.

---

## Principle

> Code and docs should never drift apart. Update them together.

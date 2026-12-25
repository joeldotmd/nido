# Agent Instruction Inheritance

## Purpose

Nested `AGENTS.md` files add local rules on top of root rules and must never weaken root constraints.

## Root Contract

The root `AGENTS.md` is the ground truth contract for the entire repository. Keep it short and route detailed topics to `.agents/rules/`.

## Nested AGENTS.md

Subpackages and directories can have their own local `AGENTS.md` when they need specific guidance:

```text
root AGENTS.md
    ↓
packages/<pkg>/AGENTS.md
    ↓
subsystem/AGENTS.md
```

## How Inheritance Works

Agents follow the root rules **plus** the nearest local package guide.

A local `AGENTS.md` can add package-specific tools (like Vitest in `apps/web`), but can **never** override root safety constraints:

- User authority and intent
- Destructive-operation safety
- User privacy, security, and auth boundaries
- Core dependency direction (Core must stay pure)
- Secret handling and credential protection
- Verification honesty
- Human and agent flow parity requirements

## Repository Instructions vs. Installed Nido Agent Assets

Keep these layers separate:

```text
source repository
→ AGENTS.md
→ .agents/rules/
→ .agents/skills/ when present

installed Nido Home
→ <nido-home>/.nido/agents/rules/
→ <nido-home>/.nido/agents/skills/
```

Repository instructions govern engineering work in this checkout. Installed Nido assets govern supported
runtime/user-agent behavior for an installation.

Do not treat one layer as an implicit permission grant or replacement for the other.

See `.agents/rules/instruction-scope.md`.

## Zero Duplication

Never copy-paste root rules into package-level `AGENTS.md` files.

A package `AGENTS.md` should only cover:

- Package role & purpose
- Local tech stack & tools
- Package-specific commands
- Local invariants and gotchas

## When to Add a Nested File

Only create a package `AGENTS.md` when the package actually has real code and distinct local rules. Don't create empty placeholder files just for organizational symmetry.

When nested ownership or instruction routing changes, apply `.agents/rules/instruction-maintenance.md`.

---

## Principle

> Inherit from root, specialize locally, never duplicate parent rules.

# Nido Skill Authoring

## Purpose

Define when and how to build, update, and test Nido agent skills.

A skill is procedural guidance over existing Nido tools. It must **never** become a second copy of Nido business logic.

## When Do You Need a Skill?

Create or update a skill when an AI agent needs step-by-step guidance to pull off a multi-step or policy-sensitive workflow.

Examples:

- `setup-nido`
- `create-project`
- `manage-repositories`
- `configure-sync`
- `configure-encryption`
- `reconcile-planning`
- `recover-or-rollback`

Don't create a skill for basic one-shot operations (like "fetch object by ID").

## Before Creating a New Skill

1. Search existing skills to see if the workflow is already covered.
2. Prefer extending an existing skill over creating near-duplicates.
3. Create a new skill only for distinct, reusable multi-step workflows.
4. Avoid overlapping skills with ambiguous ownership.

## Naming Conventions

Use short, verb-driven names that describe the action:

- ✅ `setup-nido`, `create-project`, `manage-repositories`, `configure-sync`
- ❌ `nido-helper`, `utilities`, `misc`, `agent-tools` (too vague)

## Where Skills Live

Installed global Nido skills go in:

```text
<nido-home>/.nido/agents/skills/<skill-name>/SKILL.md
```

`<nido-home>/.nido/agents/skills/` is the installed runtime location.

Built-in/source Nido skills belong under:

```text
<source-repo>/.agents/skills/<skill-name>/
```

Do not confuse source-authoring assets with installed per-Home runtime assets.

## Anatomy of a Great Skill

A Nido skill must clearly state:

1. **Purpose**: What it does.
2. **When to use / When NOT to use**: Clear boundary triggers.
3. **Prerequisites & Compatibility**: Required tools, environment, or minimum versions.
4. **Inputs & Outputs**: What the agent needs and what it produces.
5. **Step-by-Step Flow**: The exact procedural steps.
6. **Confirmation Points**: Where the agent MUST stop and ask the human for approval.
7. **Ambiguous & Error Paths**: How to handle edge cases, recovery, and rollbacks.

## How to Design the Workflow

Before designing the skill, inspect the corresponding human workflow. Preserve the same choices, permissions, confirmations, and Core semantics.

A skill orchestrates existing Nido capabilities — it never bypasses them:

```text
✅ GOOD WORKFLOW:
Understand request
→ Inspect current state
→ Plan operation
→ Call typed Nido Core/MCP capability
→ Ask for confirmation if risky
→ Verify result

❌ BAD WORKFLOW:
Skill directly rewrites internal DB or config files
→ Bypasses Core validation
→ Ignores user permissions
→ Hallucinates custom state transitions
```

## Skills Never Grant Extra Authority

A skill is just instructions. It cannot give an agent special permissions:

- Always enforce confirmation prompts before destructive actions.
- Respect resource scopes, revision/precondition checks, audit requirements, and destructive-operation guards.
- Respect privacy scopes and auth limits in Core code.
- Never hardcode secrets, tokens, or private user data into a skill.

## Permission Boundary

A skill cannot grant authority. It must use capabilities already authorized for the principal/connection and
must preserve Core-enforced confirmation, scope, revision, audit, and destructive-operation rules.

See `.agents/rules/agent-permissions.md`.

## Skill Maintenance and Parity

When an underlying Nido capability or human workflow changes, update affected skills in the same change:

- Check `.agents/rules/agent-flow-parity.md` for workflow parity.
- Check `.agents/rules/instruction-maintenance.md` for doc and skill freshness.

## Planned Built-In Authoring Skill

When built-in skill authoring is implemented, Nido should provide:

```text
create-nido-skill/
└── SKILL.md
```

Its workflow guides an agent through:

```text
inspect feature/spec
→ identify human flow
→ identify underlying Nido capabilities
→ locate related existing skills
→ decide create vs update
→ define authority & confirmation boundaries
→ author/update SKILL.md
→ validate references & tools
→ exercise representative agent flow
→ update routing & docs
→ verify instruction freshness
```

## Verification Checklist for Skills

A skill isn't done just because you wrote `SKILL.md`. Check that:

1. Every tool, command, and capability referenced in the skill actually exists.
2. Inputs, outputs, and permissions match current Core/MCP contracts.
3. Ambiguous and error paths are clear and recoverable.
4. Confirmation prompts fire before destructive actions.
5. The agent reaches the intended result in a representative run.
6. Zero domain business logic lives exclusively in the markdown file.
7. Related documentation and routing tables remain current.

---

## Principle

> A skill teaches an agent how to use Nido. Core enforces the rules.

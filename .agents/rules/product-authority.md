# Product and Specification Authority

## Purpose

The user decides what Nido does and how it looks. Check approved product decisions before changing behavior; existing code and task plans don't override them.

## The User Decides

The user you're working with decides what Nido does, how it looks and what it's built with. Don't decide any of it yourself, even when the answer seems obvious, or a plan, a rule or the existing code seems to imply it. Asking only when you're unsure isn't enough.

This covers:

- **Behavior:** what a feature, screen, command, API or background job does, including edge cases, errors, timing, limits and any other number.
- **Look and layout:** anything a person sees, including what's shown, removed or hidden, and its size, shape, color and motion.
- **Wording:** any text a person reads. Use the user's exact wording (`writing-style.md`, "The User's Exact Wording").
- **Features:** adding, removing, replacing or reshaping a feature or part of one, including something that already exists outside your task.
- **Dependencies and tools:** adding, removing, upgrading or replacing a package, service or tool.
- **Data:** where Nido stores anything, file formats, and what gets created, moved or deleted on disk.
- **Scope:** anything the task doesn't ask for, and any departure from the plan.
- **Meaning:** anything in the task, the plan or the user's words that can be read more than one way.

When unsure whether a choice is covered, treat it as covered.

For each choice:

1. Stop that part of the work.
2. Tell the user what exists today and what needs deciding.
3. Give 2 to 4 options, each with what a person would see or what Nido would do.
4. Recommend one and say why.
5. Wait for the answer. Keep working only on what doesn't depend on it.

Don't build a choice first and ask afterwards, and don't pick a default "for now". Review suggestions count too, including Kody's: ask before applying one that changes anything above.

## Code Is Implementation, Not Product Spec

Source code implements Nido — it doesn't define the product by accident.

Before making product-significant changes, check approved specs, ADRs (architecture decision records), and plans instead of guessing from existing code. They aren't published in this repository: when you don't have the one you need, ask the user, as "The User Decides" says.

## Intended Behavior, Current Implementation, and Task Plans

Keep these distinct:

```text
approved product/architecture decisions
→ intended Nido behavior and architecture

repository code/tests/config
→ current implementation facts

task plan/spec
→ requested implementation path from current state toward the approved target
```

A plan does not silently override repository safety rules or approved architecture. Existing code does not
silently override approved product intent. A target spec does not prove that the behavior is already implemented.

Historical/archived implementation material is reference/provenance unless current authority explicitly reactivates it.

## When Code and Specs Conflict

If existing code contradicts an approved spec:

1. Stop and identify the mismatch.
2. Check which source is authoritative.
3. Don't silently bend the intended product around existing code quirks.
4. Update code and docs together when an approved design changes.

## Product-Significant Areas

Check specs before modifying:

- Nido Home or Nest layout
- Object identity, naming, and path models
- Markdown templates, frontmatter, and metadata contracts
- Project / Area / Resource semantics
- Planning objects, views, synchronization, and reconciliation
- Sync, storage, persistence, backup, and versioning rules
- Audit logs, provenance, and rollback/recovery semantics
- Client and adapter contracts (CLI, Web, API, MCP wire formats)
- Human or agent workflows (`.agents/rules/agent-flow-parity.md`)
- Repository registration and migration
- Auth, privacy, and encryption models

## Local Engineering Freedom

You don't need an ADR for every function.

Make internal code choices yourself when nobody using Nido can see them and "The User Decides" doesn't cover them: names of private functions and variables, how code is split into files, how tests are organized, performance tweaks that change nothing a person sees, and refactors that keep behavior the same. Keep package boundaries and approved product behavior.

## Single Source of Truth

- When a feature changes an established contract, update the governing doc in the same change.
- Don't leave critical architectural decisions buried in chat transcripts or ephemeral PR comments.
- Don't copy-paste product truth across multiple documents — link to the canonical spec.

---

## Principle

> Code delivers the spec. The user makes the decisions. When in doubt, ask.

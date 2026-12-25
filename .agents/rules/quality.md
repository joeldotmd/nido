# Quality and Minimalism

## Purpose

Make the smallest change that actually solves the problem.

Reuse existing code, types, tests, docs, and data before adding new structure.

Do not trade away safety, validation, accessibility, privacy, auditability, or data-loss protection just to make a patch shorter.

Smallest correct change does not mean fewest files. Split responsibilities when keeping them together would make ownership worse.

## Code

Prefer:

- direct code over speculative abstractions
- existing types/helpers over near-duplicates
- one clear implementation over compatibility branches nobody asked for
- local fixes over broad rewrites
- explicit behavior over generic frameworks with one caller

Avoid:

- helpers that only rename one expression without making code clearer
- wrappers with no policy or abstraction value
- new packages created for symmetry
- duplicate domain types
- defensive branches for impossible states instead of fixing the model
- catch-all error handling that hides failures
- comments that restate the code
- placeholders, TODO scaffolding, or future hooks without a current requirement
- turning one existing file into the default home for every related behavior
- adding parallel helpers, components, schemas, validation, or domain logic without checking what already exists

Extract when there is a real boundary, repeated behavior, policy, or second implementation.

## Future-Facing Rules vs. Speculative Code

Defining an approved target constraint is not the same as implementing speculative infrastructure.

Rules may state what future persistence, sync, retrieval, permissions, or background work must preserve.
Do not create packages, abstractions, dependencies, or placeholder runtime code until an active requirement needs them.

## Documentation

Write like a senior developer handing useful context to another developer.

Prefer:

- concrete facts
- short sections
- exact paths, commands, ownership, and constraints
- one statement of each rule
- links/references instead of copied explanations
- examples only when they make the rule clearer

Avoid:

- repeating the same conclusion in multiple sections
- filler intros or closing summaries
- corporate/inflated language like "robust", "comprehensive", "enterprise-grade", "powerful", or "best-in-class" unless it has a specific technical meaning
- presenting speculative future architecture as current fact
- unnecessary headings
- empty template sections
- long lists when the current requirement is narrow
- prose that only translates obvious code/config into sentences

If a sentence does not add a rule, decision, constraint, reason, or useful fact, cut it.

See `.agents/rules/writing-style.md` for voice, tone, and code comment guidance.

## Tests

Add tests for behavior, invariants, regressions, and real boundaries.

Avoid tests that only mirror implementation details or assert trivial language/runtime behavior.

## Changes

Do not broaden scope to clean up unrelated code.

If a broader issue matters, report it separately.

## Review Checklist

Before completion, ask:

1. Is this the smallest coherent implementation?
2. Did I reuse what already exists?
3. Did I add an abstraction before it had a real need?
4. Did I add docs that duplicate another source?
5. Is any wording filler, generic, speculative, or unnatural? Read new or changed human-facing text in context as the intended reader. For interface changes, review it with the surrounding controls and actual behavior, not just as isolated strings. Follow `writing-style.md`.
6. Did simplification remove a real safety/control boundary?
7. Can any new file, type, helper, section, or dependency be removed without losing required behavior?

If yes, simplify before completion.

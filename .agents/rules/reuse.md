# Reuse and Existing Capabilities

## Purpose

Before you build something new, check whether Nido already solves it.

Prefer one clear implementation over two versions of the same thing that can drift apart.

Reuse applies to:

- code
- domain logic
- schemas
- validation
- utilities
- components
- hooks
- services
- clients
- packages
- platform/runtime features
- installed dependencies

## Reuse Order

Before writing new logic:

1. Check whether Nido already has the capability.
2. Check whether an existing module, service, helper, component, hook, schema, or shared contract should own it.
3. Check whether an installed dependency already solves it.
4. Check whether the runtime/platform or standard library solves it.
5. Only then add the minimum new code.

Do not skip the search because writing a fresh implementation looks faster.

## Established Dependencies

If the repo already uses a package, helper, abstraction, or pattern for a concern, use that by default when it fits.

Do not add a competing package or parallel implementation unless the existing option clearly does not meet the requirement.

Examples:

- runtime/schema validation → use the existing Zod patterns when they fit
- UUID generation, parsing, or validation → use the existing UUID package/helper
- HTTP behavior → use Fastify and the repo's existing Fastify/plugin patterns
- frontend validation → reuse shared schemas when the architecture allows it
- testing → use the test tooling already established for that workspace

These are examples, not a permanent dependency registry.

Inspect current dependencies and nearby code before assuming a specific package or API.

Do not:

- hand-roll validation when the existing validation stack already solves it
- create a second UUID implementation
- add another library for a problem the repo already solves
- duplicate parsers, serializers, schemas, or domain rules
- copy an existing helper into another app and maintain it separately

## Existing Code

Search before creating:

- helpers
- utilities
- validators
- schemas
- domain services
- parsers
- serializers
- filesystem helpers
- hooks
- components
- API clients
- formatters
- test helpers
- configuration logic

If an existing implementation almost fits, extend or generalize it when that keeps ownership clear.

Do not force reuse between unrelated concepts just because the code looks similar.

Reuse should follow shared meaning and ownership, not superficial similarity.

## Shared Domain Logic

Business and domain rules need one owner.

If CLI, API, MCP, and Web all need the same rule, reuse the right Core/shared capability instead of reimplementing it in each adapter.

Adapters can translate input and output. They must not invent parallel domain policy.

## Reuse Safety-Critical Owners

Before implementing a new path for persistence, permissions, filesystem mutation, sync, retrieval, caching,
providers, or recovery, find the existing owner first.

Do not create an adapter-, connector-, or job-specific copy of those policies merely because the caller is different.

## UI Reuse

Before creating a new UI component or hook:

1. Check nearby feature-local components/hooks.
2. Check existing shared primitives or design-system components.
3. Reuse or extend an existing one when the behavior and purpose match.
4. Create a new one only when it has a genuinely different job.

Do not create duplicate components under different names.

Do not make something globally shared just because two pieces of markup look similar.

Promote shared UI only when there is a real reusable contract.

## Dependency Additions

Before adding a dependency, check:

- whether the repo already has equivalent functionality
- whether an installed dependency already solves it
- whether the runtime/platform or standard library solves it
- whether the new dependency adds something the existing options do not

Do not add an alternative library for the same concern without a concrete reason.

## Relationship to Modularity

Reuse and modularity support each other.

Do not keep unrelated behavior in one god file just to avoid adding modules.

Do not create duplicate modules just to avoid changing the real shared owner.

Aim for:

```text
one clear responsibility
+
one shared implementation
+
multiple real consumers
```

See `.agents/rules/modularity.md`.

## Completion Check

Before calling work complete, ask:

- Did I recreate logic that already exists?
- Did I create a second implementation of something the repo already solves?
- Did I bypass an installed dependency already used for this problem?
- Did I duplicate a schema, validator, component, hook, helper, or domain rule?
- Should this change reuse or extend an existing owner instead?
- Did reuse create bad coupling between unrelated code?

Fix unnecessary duplication before completion.

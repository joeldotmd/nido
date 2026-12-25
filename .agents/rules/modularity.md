# Modularity

## Purpose

Keep modules focused.

Do not create or grow god files that mix separate jobs like parsing, validation, persistence, transformation, orchestration, rendering, transport, state management, or type ownership.

Split by responsibility and coupling, not line count.

## Before Adding to an Existing File

Before adding meaningful behavior to a file, ask:

1. Does this belong to the file's current job?
2. Does it have its own inputs, outputs, dependencies, or rules?
3. Would adding it make the file own two separate concerns?
4. Does a sibling module already own it?
5. Would a focused sibling make the code easier to understand?

If it has a separate job, create or reuse a focused module instead of stuffing more into the existing file.

Do not wait until the file is huge.

## Use the Right Shape for the Framework

Apply this rule using the normal conventions of the app, package, and framework you are working in.

Backend/Core code might look like:

```text
loader.ts       → loading/discovery
parser.ts       → parsing
validation.ts   → validation
materialize.ts  → filesystem/materialization
preview.ts      → preview/projection
types.ts        → shared local types
index.ts        → public exports
```

A frontend feature might look like:

```text
FeaturePage.tsx
FeatureForm.tsx
useFeature.ts
featureSchema.ts
featureApi.ts
featureTypes.ts
FeaturePage.test.tsx
```

These are examples, not required filenames.

Do not force backend patterns onto frontend code or frontend patterns onto backend/Core code.

## Orchestration

Orchestrators and entry points can call several focused modules. They should not absorb all of those modules' implementation.

Good:

```text
setup.ts
→ parse config
→ validate config
→ materialize structure
```

with parsing, validation, and materialization owned separately.

Bad:

```text
setup.ts
→ contains parser
→ contains validation
→ contains filesystem logic
→ contains formatting
→ contains persistence
```

An orchestrator coordinates work. It should not become the home for every piece of work it coordinates.

## Split When Responsibility Starts to Blur

A split is probably useful when:

- the file owns multiple separate concerns
- different groups of functions work on different concepts
- sections depend on unrelated sets of dependencies
- one part can be tested or reused on its own
- callers only need different parts of the file
- adding one feature keeps touching unrelated sections
- the filename becomes vague because the file does too much
- the file is becoming a dumping ground for nearby behavior

## File Size

Do not split just to make files shorter.
File size is a smell, not the rule.
A long cohesive parser can be fine.
A short file mixing storage, validation, and orchestration can still be a god file.

## Keep Related Code Together

Do not over-split into one-function files, pointless wrappers, or abstractions with no real job.

Use the smallest set of modules that gives each meaningful concern a clear owner.

## Types

Keep types close to the code that owns them.

Use a local shared type module (`types.ts`) when several sibling modules really share the same contracts.

Do not create broad global type dumping grounds.

Do not duplicate the same contracts across adapters or packages.

## Public Module Boundaries

Use the normal public-entry pattern for the package/framework when a real public boundary is useful.

Examples:

- `index.ts` barrel exports
- package `exports` in `package.json`
- route modules
- component entry files
- framework-native public module patterns

These are examples, not requirements.

Do not create barrel files just for symmetry.

Use them when they provide a useful public API.

Do not use them to hide circular dependencies or unclear ownership.

## Existing Structure

Before creating a new module:

- inspect sibling files and nearby patterns
- reuse an existing owner when one already exists
- follow the app/package/framework's existing structure
- avoid overlapping modules with slightly different names
- avoid reorganizing unrelated code during focused work

See `.agents/rules/reuse.md` before adding new helpers, logic, dependencies, components, or shared behavior.

## Target Rules Do Not Pre-Create Structure

A future-facing rule may define ownership or invariants before implementation exists. It does not require
creating empty modules, packages, folders, or abstractions in advance.

Create structure when the implementation has a real responsibility to place.

## Completion Check

Before calling implementation complete, ask:

- Did any file pick up a second unrelated job?
- Did an orchestrator absorb logic that belongs in focused modules?
- Did I create a dumping-ground file?
- Did I force the wrong structural pattern onto this framework?
- Should any new responsibility be a focused sibling module instead?

If yes, fix the structure before completion unless keeping it together is clearly the simpler, more cohesive design.

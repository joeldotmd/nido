# TypeScript Rules

## Purpose

Keep strict TypeScript enabled and validate untrusted data at runtime boundaries.

## Compiler Baseline

Strict TypeScript is required.

Do not weaken shared compiler settings to make a local error disappear.

## `any`

Avoid `any`.

At untrusted or external boundaries, prefer `unknown`, then validate and narrow.

If a third-party type forces `any`, contain it at the boundary and expose a typed internal result.

## Domain Types

Use explicit types for meaningful domain concepts and state.

Prefer discriminated unions for workflows with known states.

Example shape:

```ts
type Result =
  | { status: "success"; value: Value }
  | { status: "conflict"; reason: string }
  | { status: "denied"; reason: string };
```

Make impossible states difficult to represent.

## External Input

Treat as untrusted:

- HTTP bodies/query/path input
- MCP arguments
- CLI input
- template frontmatter
- Markdown metadata
- filesystem metadata
- connector/provider responses
- persisted data read from outside a validated store
- imported or synced manifests/content
- transported action/blueprint/plan payloads

Validate before converting to domain values.

## Type Ownership

Define a domain concept once in its owning package.

Do not create parallel `Project`, `Nest`, `Repository`, or planning types independently in API, MCP, CLI, and Web.

Transport-specific request/response types may wrap or map domain contracts where needed.

## Inference

Use inference when it keeps code clear.

Add explicit annotations when they:

- define a public contract
- protect a domain boundary
- improve readability
- prevent unintended widening
- document an invariant

## Casts & Assertions

Never use type assertions (`value as Type` or `<Type>value`), in code, tests and stories alike. `as const` and import or export renames are fine.

- Use a type guard, a schema for data from files or the network, or a typed helper instead.
- Don't add a cast with a comment as a workaround. If one truly can't be removed, stop and ask.
- Don't widen a typed value to `any`/`unknown` only to narrow it back without a real check.

## Anti-Slop TypeScript Guardrails

Avoid low-evidence AI coding habits:

- **No conditional empty-object spreads**: Avoid `{ ...(condition ? { prop: value } : {}) }`. Use explicit property assignment or clean conditionals.
- **No shape suffixes in symbol names**: Do not name variables by their data structure (e.g. `usersArray`, `userObject`, `configMap`). Name by domain meaning (`users`, `user`, `config`).
- **No loose dictionary types**: Avoid `Record<string, any>`. Use strict interfaces, domain schemas, or `Record<string, unknown>`.
- **No redundant runtime typeof**: Avoid `typeof x === "string"` when TypeScript static types already guarantee the type.
- **Test through dependency injection**: Avoid monkey-patching module imports in tests; design components and services with injectable dependencies.

## Exhaustiveness

Handle domain state exhaustively where practical.

When adding a new state, compiler failures in relevant switch/branch logic are desirable.

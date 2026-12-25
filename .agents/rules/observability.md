# Observability

## Purpose

Make important behavior diagnosable without turning logs into a copy of user context.

## Current State

Nido does not need to pretend it already has a universal logger/tracing platform.

Use structured conventions first; add infrastructure only when justified.

## Structured Events

Prefer:

```text
stable event name
safe correlation ID
subsystem
outcome
duration/counts when useful
safe error classification
```

Avoid giant interpolated prose and raw object dumps.

## Correlation

Use opaque operation/run IDs for multi-step workflows such as:

- setup
- sync
- retrieval/indexing
- connector actions
- migrations
- background jobs
- recovery

Do not use private content or secrets as correlation IDs.

## Outcome Classification

Useful categories may include:

```text
success
partial
degraded
skipped
denied
conflict
rate_limited
retryable_failure
permanent_failure
```

Keep exact subsystem enums owned by the subsystem.

## Privacy

Do not log full private files, conversations, tokens, provider payloads, auth headers, signed URLs, or
unnecessary machine paths.

See `privacy-security.md`.

## Audit Separation

Audit/provenance for consequential mutations is not the same thing as debug logging.

See `audit-recovery.md`.

## Principle

Structured, privacy-aware signals over noisy logs.

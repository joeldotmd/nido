# Audit, Recovery, and Reversibility

## Purpose

Consequential Nido mutations should be attributable, inspectable, and recoverable in proportion to their risk.

## Audit vs Logs

Audit records answer:

```text
who/what changed what
when
under which authority
with which outcome
```

Operational logs answer debugging/health questions.

Do not rely on disposable console logs as the only audit trail for important mutations.

## Consequential Operations

Examples:

- setup/materialization
- destructive file changes
- repo moves/migrations
- sync conflict resolution
- permission changes
- connector configuration changes
- schema migration
- broad automated organization
- rollback/recovery itself

## Recovery Design

Before a multi-step mutation, decide:

- what can be retried safely
- what state proves progress
- how interrupted work resumes
- how identities remain stable
- what content needs backup
- when manual resolution is required

Do not build a universal event-sourcing system when a small transaction/checkpoint is enough.

## Preconditions

Use revision/precondition checks where stale state can make a reviewed operation unsafe.

Re-inspect real state before consequential execution.

## Reversibility

Prefer reversible changes when practical.

Rollback must not overwrite newer user changes blindly.

Recovery uses current real state plus durable operation metadata, not stale assumptions.

## Privacy

Audit records can contain sensitive metadata.

Record enough to prove/diagnose the action without copying private content unnecessarily.

## Principle

Make consequential automation safe to interrupt, explain, and recover.

# Sync and Replication

## Purpose

Sync moves authoritative user state between locations. It must not guess through conflicts or silently erase data.

## Current State

Nido's complete pluggable sync architecture is still evolving.

Do not describe a connector/provider as canonical until implemented/approved.

## Target Direction

Nido should support sync capabilities through clear provider/connector boundaries without making one provider
the product architecture.

Sync may eventually cover different resource classes, including Nests and repository-related state, with
different policies.

## Required Sync Contract

Every sync implementation must define:

- source/replica roles
- included/excluded resources
- identity mapping
- directionality
- conflict detection
- conflict resolution
- deletion semantics
- offline behavior
- retry/checkpoint behavior
- encryption/transport
- provider limits
- audit/observability

## Identity

Use stable Nido IDs where object identity matters.

Do not treat matching paths/names as sufficient proof that two objects are the same.

## Conflicts

Never resolve ambiguous conflicts by last-write-wins merely because it is easy unless that exact data class
has an approved LWW policy.

Surface conflicts with enough provenance/version information for deterministic or human resolution.

## Deletes

Deletion propagation is high risk.

Distinguish:

- deleted locally
- archived
- intentionally absent
- provider missing
- permission denied
- sync failure

Do not convert provider absence into destructive deletion without an explicit contract.

## Repositories

Syncing Nido references/metadata about a repo is distinct from syncing the physical Git repository itself.

Do not move/copy user repos as an incidental side effect of Nest sync.

## Offline/Retry

Assume interruption, duplicate delivery, and reconnection.

Make sync idempotent and checkpointed where necessary.

## Principle

Sync is explicit replication with stable identity and conflict policy, not blind file copying.
